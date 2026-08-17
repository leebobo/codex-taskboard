import { spawn, type ChildProcessByStdio } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import type { Readable } from "node:stream";

import JSZip from "jszip";

import { readRuntime, type RuntimeDescriptor } from "../../packages/local-app/src/runtime.js";
import { getDataPaths } from "../../packages/platform/src/index.js";
import { packagePlugin } from "../../scripts/package-plugin.js";

export interface PackagedCliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface PackagedCliFixture {
  readonly dataRoot: string;
  readonly cliPath: string;
  cli(args: string[]): Promise<PackagedCliResult>;
  close(): Promise<void>;
}

type PackagePlatform = "win32" | "darwin";
export type OwnedRuntimeObservation = "exited" | "same-instance" | "different-instance" | "unknown";

type RunCli = (
  cliPath: string,
  dataRoot: string,
  args: string[],
  timeoutMs?: number,
) => Promise<PackagedCliResult>;

export interface PackagedCliFixtureLifecycleOptions {
  temporaryRoot: string;
  extractionRoot: string;
  dataRoot: string;
  cliPath: string;
  runCli?: RunCli;
  readDescriptor?: () => Promise<RuntimeDescriptor | null>;
  observeRuntime?: (descriptor: RuntimeDescriptor) => Promise<OwnedRuntimeObservation>;
  removeTemporaryRoot?: (root: string) => Promise<void>;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
  shutdownTimeoutMs?: number;
}

const TEMP_PREFIX = "codex-taskboard-packaged-cli-";
const CLI_TIMEOUT_MS = 30_000;
const CLI_GRACEFUL_CLOSE_TIMEOUT_MS = 2_000;
const CLI_FORCED_CLOSE_TIMEOUT_MS = 2_000;
const SHUTDOWN_TIMEOUT_MS = 10_000;
const OBSERVATION_INTERVAL_MS = 50;
const DELETE_MAX_RETRIES = 3;
const DELETE_RETRY_DELAY_MS = 100;

async function extractArchive(archivePath: string, extractionRoot: string): Promise<void> {
  const zip = await JSZip.loadAsync(await readFile(archivePath));
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    const target = resolve(extractionRoot, ...entry.name.split("/"));
    const targetRelative = relative(extractionRoot, target);
    if (targetRelative.startsWith(`..${sep}`) || targetRelative === ".." || isAbsolute(targetRelative)) {
      throw new Error(`Archive entry escapes the fixture root: ${entry.name}`);
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, await entry.async("uint8array"));
  }
}

export type PackagedCliChild = ChildProcessByStdio<null, Readable, Readable>;

export interface RunPackagedCliOptions {
  timeoutMs?: number;
  gracefulCloseTimeoutMs?: number;
  forcedCloseTimeoutMs?: number;
  signalChild?: (child: PackagedCliChild, signal: NodeJS.Signals) => boolean;
}

export function runPackagedCli(
  cliPath: string,
  dataRoot: string,
  args: string[],
  options: RunPackagedCliOptions = {},
): Promise<PackagedCliResult> {
  return new Promise((resolveResult, reject) => {
    const child = spawn(process.execPath, [cliPath, ...args], {
      env: {
        ...process.env,
        PLUGIN_DATA: dataRoot,
        TASKBOARD_MCP_DISABLED: "1",
      },
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const childPid = child.pid;
    const command = args.join(" ") || "<no arguments>";
    const timeoutMs = options.timeoutMs ?? CLI_TIMEOUT_MS;
    const gracefulCloseTimeoutMs = options.gracefulCloseTimeoutMs ?? CLI_GRACEFUL_CLOSE_TIMEOUT_MS;
    const forcedCloseTimeoutMs = options.forcedCloseTimeoutMs ?? CLI_FORCED_CLOSE_TIMEOUT_MS;
    const signalChild = options.signalChild ?? ((ownedChild, signal) => ownedChild.kill(signal));
    let stdout = "";
    let stderr = "";
    let closed = false;
    let timedOut = false;
    let settled = false;
    const signals: NodeJS.Signals[] = [];
    const terminationNotes: string[] = [];
    const closeWaiters = new Set<{
      timer: ReturnType<typeof setTimeout>;
      resolve: (closedBeforeDeadline: boolean) => void;
    }>();
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    const onStdout = (chunk: string) => { stdout += chunk; };
    const onStderr = (chunk: string) => { stderr += chunk; };
    child.stdout.on("data", onStdout);
    child.stderr.on("data", onStderr);

    const clearCloseWaiters = (closedBeforeDeadline: boolean) => {
      for (const waiter of closeWaiters) {
        clearTimeout(waiter.timer);
        waiter.resolve(closedBeforeDeadline);
      }
      closeWaiters.clear();
    };
    const removeOwnedListeners = () => {
      child.off("error", onError);
      child.off("close", onClose);
      child.stdout.off("data", onStdout);
      child.stderr.off("data", onStderr);
    };
    const timeoutDetails = (reason: string) => [
      `${reason} for ${command}: pid=${childPid ?? "<unavailable>"}.`,
      `signals: ${signals.join(" -> ") || "<none>"}`,
      `termination notes: ${terminationNotes.join("; ") || "<none>"}`,
    ].join("\n");
    const rejectWithOutput = (message: string, detach = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearCloseWaiters(false);
      removeOwnedListeners();
      if (detach) {
        child.stdout.destroy();
        child.stderr.destroy();
        child.unref();
      }
      reject(new Error([
        message,
        `stdout: ${stdout.trim() || "<empty>"}`,
        `stderr: ${stderr.trim() || "<empty>"}`,
      ].join("\n")));
    };
    const resolveWithOutput = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearCloseWaiters(false);
      removeOwnedListeners();
      resolveResult({ exitCode: code ?? -1, stdout, stderr });
    };
    const waitForClose = (milliseconds: number): Promise<boolean> => {
      if (closed) return Promise.resolve(true);
      return new Promise((resolveWait) => {
        let waiter: {
          timer: ReturnType<typeof setTimeout>;
          resolve: (closedBeforeDeadline: boolean) => void;
        };
        const timer = setTimeout(() => {
          closeWaiters.delete(waiter);
          resolveWait(closed);
        }, milliseconds);
        waiter = { timer, resolve: resolveWait };
        closeWaiters.add(waiter);
      });
    };
    const sendSignal = (signal: NodeJS.Signals) => {
      signals.push(signal);
      try {
        if (!signalChild(child, signal)) terminationNotes.push(`${signal} returned false`);
      } catch (error) {
        terminationNotes.push(`${signal} failed: ${errorMessage(error)}`);
      }
    };
    const terminateTimedOutChild = async () => {
      sendSignal("SIGTERM");
      if (await waitForClose(gracefulCloseTimeoutMs)) return;
      if (settled) return;
      sendSignal("SIGKILL");
      if (await waitForClose(forcedCloseTimeoutMs)) return;
      if (settled) return;
      rejectWithOutput(timeoutDetails("Packaged CLI did not close after forced termination"), true);
    };
    function onError(error: Error) {
      if (timedOut) {
        terminationNotes.push(`child error: ${error.message}`);
        return;
      }
      rejectWithOutput(`Packaged CLI failed for ${command}: ${error.message}`);
    }
    function onClose(code: number | null) {
      closed = true;
      clearCloseWaiters(true);
      if (timedOut) {
        rejectWithOutput(timeoutDetails("Packaged CLI timed out"));
        return;
      }
      resolveWithOutput(code);
    }

    child.once("error", onError);
    child.once("close", onClose);
    const timeout = setTimeout(() => {
      if (settled || closed) return;
      timedOut = true;
      void terminateTimedOutChild().catch((error: unknown) => {
        terminationNotes.push(`termination sequence failed: ${errorMessage(error)}`);
        rejectWithOutput(timeoutDetails("Packaged CLI termination failed"), true);
      });
    }, timeoutMs);
  });
}

const runCli: RunCli = (cliPath, dataRoot, args, timeoutMs) => runPackagedCli(
  cliPath,
  dataRoot,
  args,
  { timeoutMs },
);

function assertOwnedTemporaryRoot(root: string): void {
  const resolvedRoot = resolve(root);
  const resolvedTemp = resolve(tmpdir());
  const relativeRoot = relative(resolvedTemp, resolvedRoot);
  if (
    relativeRoot.startsWith(`..${sep}`)
    || relativeRoot === ".."
    || isAbsolute(relativeRoot)
    || !basename(resolvedRoot).startsWith(TEMP_PREFIX)
  ) {
    throw new Error(`Refusing to remove unowned fixture directory: ${resolvedRoot}`);
  }
}

function assertOwnedChild(root: string, child: string, label: string): void {
  const childRelative = relative(resolve(root), resolve(child));
  if (childRelative === ".." || childRelative.startsWith(`..${sep}`) || isAbsolute(childRelative)) {
    throw new Error(`${label} escapes the fixture root: ${child}`);
  }
}

function isRuntimeDescriptor(value: RuntimeDescriptor | null): value is RuntimeDescriptor {
  return value !== null
    && Number.isSafeInteger(value.pid) && value.pid > 0
    && Number.isInteger(value.port) && value.port >= 1 && value.port <= 65_535
    && typeof value.instanceId === "string" && value.instanceId.length > 0
    && typeof value.controlCredential === "string" && value.controlCredential.length > 0
    && typeof value.startedAt === "string" && Number.isFinite(Date.parse(value.startedAt));
}

function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error
      ? (error as NodeJS.ErrnoException).code
      : undefined;
    if (code === "EPERM") return true;
    if (code === "ESRCH") return false;
    throw error;
  }
}

async function observeOwnedRuntime(descriptor: RuntimeDescriptor): Promise<OwnedRuntimeObservation> {
  if (!processExists(descriptor.pid)) return "exited";
  try {
    const response = await fetch(`http://127.0.0.1:${descriptor.port}/api/v1/health`, {
      headers: { "x-taskboard-instance": descriptor.instanceId },
      signal: AbortSignal.timeout(1_000),
    });
    if (!response.ok) return "unknown";
    const value: unknown = await response.json();
    if (!value || typeof value !== "object" || typeof (value as { instanceId?: unknown }).instanceId !== "string") {
      return "unknown";
    }
    return (value as { instanceId: string }).instanceId === descriptor.instanceId
      ? "same-instance"
      : "different-instance";
  } catch {
    return "unknown";
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function cleanupError(options: {
  reason: string;
  temporaryRoot: string;
  descriptor?: RuntimeDescriptor;
  priorCliError?: string;
  stopResult?: PackagedCliResult;
  stopError?: unknown;
}): Error {
  return new Error([
    `${options.reason}; fixture preserved at ${options.temporaryRoot}.`,
    options.descriptor ? `owned runtime: pid=${options.descriptor.pid} instance=${options.descriptor.instanceId}` : "owned runtime: descriptor unavailable",
    options.priorCliError ? `prior CLI error: ${options.priorCliError}` : "prior CLI error: <none>",
    options.stopResult ? `stop exit: ${options.stopResult.exitCode}` : "stop exit: <not available>",
    `stop stdout: ${options.stopResult?.stdout.trim() || "<empty>"}`,
    `stop stderr: ${options.stopResult?.stderr.trim() || "<empty>"}`,
    options.stopError ? `stop error: ${errorMessage(options.stopError)}` : "stop error: <none>",
  ].join("\n"));
}

async function observeBeforeTimeout(
  observe: () => Promise<OwnedRuntimeObservation>,
  timeoutMs: number,
): Promise<OwnedRuntimeObservation> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      observe(),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error("fixture runtime observation timed out")), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export function createPackagedCliFixtureLifecycle(
  options: PackagedCliFixtureLifecycleOptions,
): PackagedCliFixture {
  assertOwnedTemporaryRoot(options.temporaryRoot);
  assertOwnedChild(options.temporaryRoot, options.extractionRoot, "Fixture extraction root");
  assertOwnedChild(options.temporaryRoot, options.dataRoot, "Fixture data root");
  assertOwnedChild(options.extractionRoot, options.cliPath, "Fixture CLI path");
  const paths = getDataPaths(process.platform, { ...process.env, PLUGIN_DATA: options.dataRoot });
  const executeCli = options.runCli ?? runCli;
  const readDescriptor = options.readDescriptor ?? (() => readRuntime(paths, process.platform));
  const observeRuntime = options.observeRuntime ?? observeOwnedRuntime;
  const removeTemporaryRoot = options.removeTemporaryRoot
    ?? ((root) => rm(root, {
      recursive: true,
      force: true,
      maxRetries: DELETE_MAX_RETRIES,
      retryDelay: DELETE_RETRY_DELAY_MS,
    }));
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((milliseconds: number) => new Promise<void>((resolveSleep) => setTimeout(resolveSleep, milliseconds)));
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? SHUTDOWN_TIMEOUT_MS;
  let retainedDescriptor: RuntimeDescriptor | null = null;
  let descriptorReadError: string | undefined;
  let priorCliError: string | undefined;
  let closePromise: Promise<void> | undefined;

  const captureDescriptor = async () => {
    if (retainedDescriptor) return;
    try {
      const candidate = await readDescriptor();
      if (isRuntimeDescriptor(candidate)) retainedDescriptor = candidate;
    } catch (error) {
      descriptorReadError = errorMessage(error);
    }
  };

  const waitForDescriptor = async () => {
    const deadline = now() + shutdownTimeoutMs;
    while (!retainedDescriptor) {
      await captureDescriptor();
      if (retainedDescriptor || now() >= deadline) return;
      await sleep(Math.min(OBSERVATION_INTERVAL_MS, Math.max(1, deadline - now())));
    }
  };

  const waitForOwnedExit = async (descriptor: RuntimeDescriptor): Promise<OwnedRuntimeObservation> => {
    const deadline = now() + shutdownTimeoutMs;
    let lastObservation: OwnedRuntimeObservation = "unknown";
    while (true) {
      const remaining = deadline - now();
      if (remaining <= 0) {
        throw new Error(`owned runtime did not exit (${lastObservation})`);
      }
      lastObservation = await observeBeforeTimeout(
        () => observeRuntime(descriptor),
        Math.max(1, Math.min(1_000, remaining)),
      );
      if (lastObservation === "exited" || lastObservation === "different-instance") return lastObservation;
      if (now() >= deadline) throw new Error(`owned runtime did not exit (${lastObservation})`);
      await sleep(Math.min(OBSERVATION_INTERVAL_MS, Math.max(1, deadline - now())));
    }
  };

  const closeOwnedFixture = async (): Promise<void> => {
    await waitForDescriptor();
    const descriptor = retainedDescriptor;
    if (!descriptor) {
      throw cleanupError({
        reason: `Owned runtime descriptor could not be read${descriptorReadError ? ` (${descriptorReadError})` : ""}`,
        temporaryRoot: options.temporaryRoot,
        priorCliError,
      });
    }

    let stopResult: PackagedCliResult | undefined;
    let stopError: unknown;
    try {
      stopResult = await executeCli(options.cliPath, options.dataRoot, ["stop", "--json"], shutdownTimeoutMs);
    } catch (error) {
      stopError = error;
    }
    let shutdownError: unknown;
    try {
      await waitForOwnedExit(descriptor);
    } catch (error) {
      shutdownError = error;
    }
    if (stopError || stopResult?.exitCode !== 0 || shutdownError) {
      throw cleanupError({
        reason: `Owned runtime shutdown could not be verified${shutdownError ? ` (${errorMessage(shutdownError)})` : ""}`,
        temporaryRoot: options.temporaryRoot,
        descriptor,
        priorCliError,
        stopResult,
        stopError,
      });
    }

    assertOwnedTemporaryRoot(options.temporaryRoot);
    try {
      await removeTemporaryRoot(options.temporaryRoot);
    } catch (error) {
      throw cleanupError({
        reason: `Fixture deletion failed (${errorMessage(error)})`,
        temporaryRoot: options.temporaryRoot,
        descriptor,
        priorCliError,
        stopResult,
      });
    }
  };

  return {
    dataRoot: options.dataRoot,
    cliPath: options.cliPath,
    cli: async (args) => {
      try {
        return await executeCli(options.cliPath, options.dataRoot, args);
      } catch (error) {
        priorCliError = errorMessage(error);
        throw error;
      } finally {
        await captureDescriptor();
      }
    },
    close: () => {
      closePromise ??= closeOwnedFixture();
      return closePromise;
    },
  };
}

export async function startPackagedCliFixture(platform: PackagePlatform): Promise<PackagedCliFixture> {
  const temporaryRoot = await mkdtemp(resolve(tmpdir(), TEMP_PREFIX));
  const extractionRoot = resolve(temporaryRoot, "extracted");
  const dataRoot = resolve(temporaryRoot, "data");
  const buildOutputRoot = resolve(temporaryRoot, "build");
  const archiveOutputPath = resolve(temporaryRoot, `codex-taskboard-${platform}.zip`);
  const cliPath = resolve(extractionRoot, "codex-taskboard", "skills", "manage-taskboard", "scripts", "taskboard.mjs");
  await mkdir(extractionRoot, { recursive: true });
  await extractArchive(await packagePlugin(platform, { buildOutputRoot, archiveOutputPath }), extractionRoot);
  return createPackagedCliFixtureLifecycle({ temporaryRoot, extractionRoot, dataRoot, cliPath });
}
