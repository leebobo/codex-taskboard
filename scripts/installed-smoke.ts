import { spawn } from "node:child_process";
import {
  access,
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import JSZip from "jszip";

type PackagePlatform = "win32" | "darwin";

export interface RuntimeDescriptor {
  pid: number;
  port: number;
  instanceId: string;
  controlCredential: string;
  startedAt: string;
}

interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface InstalledSmokeTarget {
  archivePlatform: PackagePlatform;
  archivePath: string;
  extractionRoot: string;
  dataRoot: string;
  projectRoot: string;
  hostPlatform: NodeJS.Platform;
  hostLifecycleVerified: boolean;
}

interface InstalledSmokeResult {
  archivePlatform: PackagePlatform;
  hostPlatform: NodeJS.Platform;
  hostLifecycleVerified: boolean;
  taskId: string;
  toolCount: number;
}

export const OPTIONAL_MCP_TOOL_NAMES = [
  "taskboard_bind_project",
  "taskboard_create_task",
  "taskboard_get_task_context",
  "taskboard_start_task",
  "taskboard_update_progress",
  "taskboard_update_session",
  "taskboard_add_comment",
  "taskboard_submit_review",
  "taskboard_request_attention",
  "open_taskboard",
] as const;

const CLI_TIMEOUT_MS = 30_000;
const HTTP_TIMEOUT_MS = 3_000;
const SHUTDOWN_TIMEOUT_MS = 15_000;
const MCP_OPERATION_TIMEOUT_MS = 15_000;
const SMOKE_ROOT_SEGMENTS = ["test-results", "installed-smoke"] as const;

export function getInstalledSmokeTargets(
  workspaceRoot = process.cwd(),
  hostPlatform: NodeJS.Platform = process.platform,
): InstalledSmokeTarget[] {
  const smokeRoot = resolve(workspaceRoot, ...SMOKE_ROOT_SEGMENTS);
  return (["win32", "darwin"] as const).map((archivePlatform) => {
    const extractionRoot = resolve(smokeRoot, archivePlatform);
    return {
      archivePlatform,
      archivePath: resolve(workspaceRoot, "artifacts", `codex-taskboard-${archivePlatform}-0.1.0.zip`),
      extractionRoot,
      dataRoot: resolve(extractionRoot, "data"),
      projectRoot: resolve(extractionRoot, "project"),
      hostPlatform,
      hostLifecycleVerified: archivePlatform === hostPlatform,
    };
  });
}

export function resolveArchiveEntry(extractionRoot: string, entryName: string): string {
  const normalized = entryName.replace(/\\/g, "/");
  const segments = normalized.split("/");
  if (
    normalized.length === 0
    || normalized.startsWith("/")
    || /^[a-zA-Z]:/.test(normalized)
    || normalized.includes("\0")
    || segments.some((segment) => segment === ".." || segment === ".")
  ) {
    throw new Error(`Archive entry escapes the installed smoke root: ${entryName}`);
  }
  const target = resolve(extractionRoot, ...segments.filter(Boolean));
  const child = relative(resolve(extractionRoot), target);
  if (child === ".." || child.startsWith(`..${sep}`) || isAbsolute(child)) {
    throw new Error(`Archive entry escapes the installed smoke root: ${entryName}`);
  }
  return target;
}

export function assertOptionalMcpTools(toolNames: readonly string[]): void {
  const available = new Set(toolNames);
  const missing = OPTIONAL_MCP_TOOL_NAMES.filter((name) => !available.has(name));
  if (missing.length > 0) throw new Error(`Installed MCP is missing optional tools: ${missing.join(", ")}`);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorItems(error: unknown): unknown[] {
  return error instanceof AggregateError ? [...error.errors] : [error];
}

function combineErrors(primary: unknown, secondary: unknown, message: string): AggregateError {
  return new AggregateError([...errorItems(primary), ...errorItems(secondary)], message);
}

function assertOwnedExtractionRoot(workspaceRoot: string, target: InstalledSmokeTarget): void {
  const smokeRoot = resolve(workspaceRoot, ...SMOKE_ROOT_SEGMENTS);
  const child = relative(smokeRoot, resolve(target.extractionRoot));
  if (child !== target.archivePlatform || isAbsolute(child) || child.includes(sep)) {
    throw new Error(`Refusing to replace unowned installed smoke root: ${target.extractionRoot}`);
  }
}

interface PathInspection {
  lstat(path: string): Promise<{ isSymbolicLink(): boolean }>;
  realpath(path: string): Promise<string>;
}

const defaultPathInspection: PathInspection = { lstat, realpath };

function isMissingPath(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT");
}

function assertPathInside(root: string, path: string, label: string): void {
  const child = relative(root, path);
  if (child === ".." || child.startsWith(`..${sep}`) || isAbsolute(child)) {
    throw new Error(`${label} escapes its owned root: ${path}`);
  }
}

export async function assertNoLinkedExtractionAncestors(
  workspaceRoot: string,
  extractionRoot: string,
  inspection: PathInspection = defaultPathInspection,
): Promise<void> {
  const workspace = resolve(workspaceRoot);
  const smokeRoot = resolve(workspace, ...SMOKE_ROOT_SEGMENTS);
  assertPathInside(smokeRoot, resolve(extractionRoot), "Installed smoke extraction root");

  const realWorkspace = await inspection.realpath(workspace);
  const relativeTarget = relative(workspace, resolve(extractionRoot));
  let current = workspace;
  for (const segment of relativeTarget.split(sep).filter(Boolean)) {
    current = resolve(current, segment);
    let stats: { isSymbolicLink(): boolean };
    try {
      stats = await inspection.lstat(current);
    } catch (error) {
      if (isMissingPath(error)) continue;
      throw error;
    }
    if (stats.isSymbolicLink()) {
      throw new Error(`Refusing to replace an installed smoke root below a link or junction: ${current}`);
    }
    const realCurrent = await inspection.realpath(current);
    assertPathInside(realWorkspace, realCurrent, "Installed smoke ancestor");
  }
}

async function extractArchive(archivePath: string, extractionRoot: string): Promise<void> {
  const zip = await JSZip.loadAsync(await readFile(archivePath));
  for (const entry of Object.values(zip.files)) {
    const originalName = entry.unsafeOriginalName ?? entry.name;
    const target = resolveArchiveEntry(extractionRoot, originalName);
    if (entry.dir) {
      await mkdir(target, { recursive: true });
      continue;
    }
    await mkdir(resolve(target, ".."), { recursive: true });
    await writeFile(target, await entry.async("uint8array"));
  }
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

async function waitUntil(predicate: () => boolean | Promise<boolean>, timeoutMs: number, label: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!await predicate()) {
    if (Date.now() >= deadline) throw new Error(`${label} timed out after ${timeoutMs}ms.`);
    await new Promise<void>((resolveWait) => setTimeout(resolveWait, 50));
  }
}

function runCli(cliPath: string, dataRoot: string, args: string[], stage: string): Promise<CliResult> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, [cliPath, ...args], {
      env: { ...process.env, PLUGIN_DATA: dataRoot, TASKBOARD_MCP_DISABLED: "1" },
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const pid = child.pid ?? 0;
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });
    const finish = (error?: Error, exitCode = -1) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearTimeout(forceTimeout);
      if (error) reject(error);
      else resolveRun({ exitCode, stdout, stderr });
    };
    const forceTimeout = setTimeout(() => {
      if (!timedOut || settled) return;
      child.kill("SIGKILL");
      finish(new Error(`${stage} did not terminate after timeout (pid=${pid}).\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, CLI_TIMEOUT_MS + 3_000);
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => {
        if (!settled && processExists(pid)) child.kill("SIGKILL");
      }, 1_000).unref();
    }, CLI_TIMEOUT_MS);
    child.once("error", (error) => finish(new Error(`${stage} failed to spawn (pid=${pid}): ${error.message}`)));
    child.once("close", (code, signal) => {
      if (timedOut) {
        finish(new Error(`${stage} timed out (pid=${pid}, signal=${signal ?? "none"}).\nstdout: ${stdout}\nstderr: ${stderr}`));
        return;
      }
      finish(undefined, code ?? -1);
    });
  });
}

function parseCliData<T>(result: CliResult, stage: string): T {
  if (result.exitCode !== 0) {
    throw new Error(`${stage} failed with exit ${result.exitCode}.\nstdout: ${result.stdout}\nstderr: ${result.stderr}`);
  }
  let value: unknown;
  try {
    value = JSON.parse(result.stdout);
  } catch {
    throw new Error(`${stage} returned invalid JSON: ${result.stdout}`);
  }
  if (!value || typeof value !== "object" || (value as { ok?: unknown }).ok !== true || !("data" in value)) {
    throw new Error(`${stage} returned an invalid envelope: ${result.stdout}`);
  }
  return (value as { data: T }).data;
}

function isRuntimeDescriptor(value: unknown): value is RuntimeDescriptor {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<RuntimeDescriptor>;
  return Number.isSafeInteger(candidate.pid) && Number(candidate.pid) > 0
    && Number.isInteger(candidate.port) && Number(candidate.port) >= 1 && Number(candidate.port) <= 65_535
    && typeof candidate.instanceId === "string" && candidate.instanceId.length > 0
    && typeof candidate.controlCredential === "string" && candidate.controlCredential.length > 0
    && typeof candidate.startedAt === "string" && Number.isFinite(Date.parse(candidate.startedAt));
}

async function readRuntime(dataRoot: string): Promise<RuntimeDescriptor | null> {
  try {
    const value: unknown = JSON.parse(await readFile(resolve(dataRoot, "runtime.json"), "utf8"));
    return isRuntimeDescriptor(value) ? value : null;
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error
      ? (error as NodeJS.ErrnoException).code
      : undefined;
    if (code === "ENOENT") return null;
    throw error;
  }
}

async function runtimeHealth(descriptor: RuntimeDescriptor): Promise<string | null> {
  try {
    const response = await fetch(`http://127.0.0.1:${descriptor.port}/api/v1/health`, {
      headers: { "x-taskboard-instance": descriptor.instanceId },
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const value: unknown = await response.json();
    return value && typeof value === "object" && typeof (value as { instanceId?: unknown }).instanceId === "string"
      ? (value as { instanceId: string }).instanceId
      : null;
  } catch {
    return null;
  }
}

interface ExactRuntimeCleanupDependencies {
  readRuntime(dataRoot: string): Promise<RuntimeDescriptor | null>;
  runtimeHealth(descriptor: RuntimeDescriptor): Promise<string | null>;
  processExists(pid: number): boolean;
  kill(pid: number, signal: NodeJS.Signals): void;
  waitUntil(predicate: () => boolean | Promise<boolean>, timeoutMs: number, label: string): Promise<void>;
}

const exactRuntimeCleanupDependencies: ExactRuntimeCleanupDependencies = {
  readRuntime,
  runtimeHealth,
  processExists,
  kill: (pid, signal) => process.kill(pid, signal),
  waitUntil,
};

export async function forceStopExactRuntime(
  dataRoot: string,
  descriptor: RuntimeDescriptor,
  dependencies: ExactRuntimeCleanupDependencies = exactRuntimeCleanupDependencies,
): Promise<void> {
  const current = await dependencies.readRuntime(dataRoot);
  if (current && (current.pid !== descriptor.pid || current.instanceId !== descriptor.instanceId)) {
    throw new Error(`Refusing to stop runtime pid=${descriptor.pid}: runtime.json belongs to another instance.`);
  }
  const healthInstance = await dependencies.runtimeHealth(descriptor);
  if (healthInstance !== descriptor.instanceId) {
    throw new Error(`Refusing to stop runtime pid=${descriptor.pid}: exact instance health could not be verified.`);
  }
  if (!dependencies.processExists(descriptor.pid)) {
    throw new Error(`Cannot stop verified runtime instance ${descriptor.instanceId}: retained pid=${descriptor.pid} is no longer alive.`);
  }
  try {
    dependencies.kill(descriptor.pid, "SIGKILL");
  } catch (error) {
    if (dependencies.processExists(descriptor.pid)) throw error;
  }
  await dependencies.waitUntil(
    () => !dependencies.processExists(descriptor.pid),
    SHUTDOWN_TIMEOUT_MS,
    `Forced runtime teardown pid=${descriptor.pid}`,
  );
  await dependencies.waitUntil(
    async () => await dependencies.runtimeHealth(descriptor) !== descriptor.instanceId,
    SHUTDOWN_TIMEOUT_MS,
    `Forced runtime listener teardown instance=${descriptor.instanceId}`,
  );
}

async function verifyBootstrap(urlString: string): Promise<void> {
  const url = new URL(urlString);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.pathname !== "/bootstrap") {
    throw new Error(`Installed CLI returned a non-loopback bootstrap URL: ${urlString}`);
  }
  const exchange = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
  if (exchange.status !== 303 || exchange.headers.get("location") !== "/") {
    throw new Error(`Bootstrap exchange did not redirect to / (status=${exchange.status}).`);
  }
  const cookie = exchange.headers.get("set-cookie")?.split(";", 1)[0];
  if (!cookie?.startsWith("taskboard_session=")) throw new Error("Bootstrap exchange did not set a browser session cookie.");
  const session = await fetch(new URL("/api/v1/session", url.origin), {
    headers: { cookie },
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  if (!session.ok) throw new Error(`Bootstrap browser session was rejected (status=${session.status}).`);
  const reused = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
  const reusedBody = await reused.text();
  if (reused.status !== 401 || !reusedBody.includes("BOOTSTRAP_INVALID")) {
    throw new Error(`Bootstrap token was reusable or failed unexpectedly (status=${reused.status}).`);
  }
}

async function verifyRuntimeStopped(dataRoot: string, descriptor: RuntimeDescriptor): Promise<void> {
  await waitUntil(async () => {
    const current = await readRuntime(dataRoot);
    return !current || current.instanceId !== descriptor.instanceId;
  }, SHUTDOWN_TIMEOUT_MS, `Runtime descriptor removal instance=${descriptor.instanceId}`);
  await waitUntil(() => !processExists(descriptor.pid), SHUTDOWN_TIMEOUT_MS, `Runtime exit pid=${descriptor.pid}`);
  if (await runtimeHealth(descriptor) !== null) {
    throw new Error(`Standalone listener remained on 127.0.0.1:${descriptor.port} for instance ${descriptor.instanceId}.`);
  }
}

function stringEnvironment(overrides: Record<string, string>): Record<string, string> {
  return {
    ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    ...overrides,
  };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms.`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

interface RuntimeCleanupDependencies {
  readRuntime(dataRoot: string): Promise<RuntimeDescriptor | null>;
  forceStop(dataRoot: string, descriptor: RuntimeDescriptor): Promise<void>;
}

const runtimeCleanupDependencies: RuntimeCleanupDependencies = {
  readRuntime,
  forceStop: forceStopExactRuntime,
};

export async function withOwnedRuntimeCleanup<T>(
  dataRoot: string,
  operation: () => Promise<T>,
  dependencies: RuntimeCleanupDependencies = runtimeCleanupDependencies,
): Promise<T> {
  let result: T | undefined;
  let operationError: unknown;
  try {
    result = await operation();
  } catch (error) {
    operationError = error;
  }

  let cleanupError: unknown;
  try {
    const descriptor = await dependencies.readRuntime(dataRoot);
    if (descriptor) await dependencies.forceStop(dataRoot, descriptor);
  } catch (error) {
    cleanupError = error;
  }

  if (operationError !== undefined && cleanupError !== undefined) {
    throw combineErrors(operationError, cleanupError, "Installed runtime operation and exact cleanup both failed.");
  }
  if (operationError !== undefined) throw operationError;
  if (cleanupError !== undefined) throw cleanupError;
  return result as T;
}

interface TemporaryFileOperations {
  rename(source: string, destination: string): Promise<void>;
  access(path: string): Promise<void>;
}

const temporaryFileOperations: TemporaryFileOperations = { rename, access };

export async function withTemporarilyUnavailableFile<T>(
  path: string,
  operation: () => Promise<T>,
  operations: TemporaryFileOperations = temporaryFileOperations,
): Promise<T> {
  const disabledPath = `${path}.installed-smoke-disabled`;
  await operations.rename(path, disabledPath);

  let result: T | undefined;
  let operationError: unknown;
  try {
    result = await operation();
  } catch (error) {
    operationError = error;
  }

  let restorationError: unknown;
  try {
    await operations.rename(disabledPath, path);
  } catch (error) {
    restorationError = error;
  }
  try {
    await operations.access(path);
  } catch (error) {
    restorationError = restorationError === undefined
      ? error
      : combineErrors(restorationError, error, `Restoring ${path} failed validation.`);
  }

  if (operationError !== undefined && restorationError !== undefined) {
    throw combineErrors(operationError, restorationError, `Operation and restoration of ${path} both failed.`);
  }
  if (operationError !== undefined) throw operationError;
  if (restorationError !== undefined) throw restorationError;
  return result as T;
}

interface McpChildCloseOptions {
  close(): Promise<void>;
  pid: number | null;
  timeoutMs?: number;
  processExists?: (pid: number) => boolean;
  kill?: (pid: number, signal: NodeJS.Signals) => void;
  waitUntil?: (predicate: () => boolean | Promise<boolean>, timeoutMs: number, label: string) => Promise<void>;
}

export async function closeMcpChild(options: McpChildCloseOptions): Promise<void> {
  const timeoutMs = options.timeoutMs ?? MCP_OPERATION_TIMEOUT_MS;
  const childExists = options.processExists ?? processExists;
  const killChild = options.kill ?? ((pid: number, signal: NodeJS.Signals) => process.kill(pid, signal));
  const waitFor = options.waitUntil ?? waitUntil;
  let closeError: unknown;
  try {
    await withTimeout(options.close(), timeoutMs, "MCP close");
  } catch (error) {
    closeError = error;
  }

  let teardownError: unknown;
  if (options.pid && childExists(options.pid)) {
    try {
      killChild(options.pid, "SIGKILL");
      await waitFor(() => !childExists(options.pid!), SHUTDOWN_TIMEOUT_MS, `MCP teardown pid=${options.pid}`);
    } catch (error) {
      teardownError = error;
    }
  }

  if (closeError !== undefined && teardownError !== undefined) {
    throw combineErrors(closeError, teardownError, "MCP close and exact child teardown both failed.");
  }
  if (closeError !== undefined) throw closeError;
  if (teardownError !== undefined) throw teardownError;
}

async function verifyMcp(mcpPath: string, dataRoot: string, archivePlatform: PackagePlatform): Promise<number> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [mcpPath],
    cwd: resolve(mcpPath, ".."),
    env: stringEnvironment({ PLUGIN_DATA: dataRoot }),
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on("data", (chunk: Buffer | string) => { stderr += chunk.toString(); });
  const client = new Client({ name: "codex-taskboard-installed-smoke", version: "0.1.0" });
  let pid: number | null = null;
  let toolCount: number | undefined;
  let operationError: unknown;
  try {
    await withTimeout(client.connect(transport), MCP_OPERATION_TIMEOUT_MS, `${archivePlatform} MCP initialize`);
    pid = transport.pid;
    const listed = await withTimeout(client.listTools(), MCP_OPERATION_TIMEOUT_MS, `${archivePlatform} MCP tools/list`);
    assertOptionalMcpTools(listed.tools.map((tool) => tool.name));
    toolCount = listed.tools.length;
  } catch (error) {
    operationError = new Error(`${archivePlatform} MCP smoke failed (pid=${pid ?? transport.pid ?? "unavailable"}): ${errorMessage(error)}\nstderr: ${stderr.trim() || "<empty>"}`);
  }

  pid ??= transport.pid;
  let closeError: unknown;
  try {
    await closeMcpChild({ close: () => client.close(), pid });
  } catch (error) {
    closeError = error;
  }
  if (operationError !== undefined && closeError !== undefined) {
    throw combineErrors(operationError, closeError, `${archivePlatform} MCP operation and cleanup both failed.`);
  }
  if (operationError !== undefined) throw operationError;
  if (closeError !== undefined) throw closeError;
  return toolCount!;
}

async function smokeTarget(workspaceRoot: string, target: InstalledSmokeTarget): Promise<InstalledSmokeResult> {
  assertOwnedExtractionRoot(workspaceRoot, target);
  await assertNoLinkedExtractionAncestors(workspaceRoot, target.extractionRoot);
  await access(target.archivePath);
  const priorRuntime = await readRuntime(target.dataRoot);
  if (priorRuntime) await forceStopExactRuntime(target.dataRoot, priorRuntime);
  await rm(target.extractionRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  await mkdir(target.extractionRoot, { recursive: true });
  await extractArchive(target.archivePath, target.extractionRoot);
  await mkdir(target.projectRoot, { recursive: true });

  const packageRoot = resolve(target.extractionRoot, "codex-taskboard");
  const cliPath = resolve(packageRoot, "dist", "taskboard", "cli.js");
  const wrapperPath = resolve(packageRoot, "skills", "manage-taskboard", "scripts", "taskboard.mjs");
  const mcpPath = resolve(packageRoot, "dist", "mcp", "server.js");
  const manifestPath = resolve(packageRoot, ".mcp.json");
  const platformManifest = JSON.parse(await readFile(resolve(packageRoot, "platform.json"), "utf8")) as { platform?: unknown };
  if (platformManifest.platform !== target.archivePlatform) {
    throw new Error(`Archive platform mismatch: expected ${target.archivePlatform}, got ${String(platformManifest.platform)}.`);
  }

  let taskId = "";
  await withTemporarilyUnavailableFile(manifestPath, async () => {
    await withOwnedRuntimeCleanup(target.dataRoot, async () => {
      const open = parseCliData<{ url: string; pid: number; port: number }>(
        await runCli(wrapperPath, target.dataRoot, ["open", "--json"], `${target.archivePlatform} installed wrapper open`),
        `${target.archivePlatform} installed wrapper open`,
      );
      const runtime = await readRuntime(target.dataRoot);
      if (!runtime || runtime.pid !== open.pid || runtime.port !== open.port || await runtimeHealth(runtime) !== runtime.instanceId) {
        throw new Error(`${target.archivePlatform} CLI open did not produce a matching live runtime.`);
      }
      await verifyBootstrap(open.url);

      const sessionId = `installed-smoke-${target.archivePlatform}`;
      const bind = parseCliData<{ project: { id: string; path: string } }>(
        await runCli(cliPath, target.dataRoot, [
          "project", "bind",
          "--project-path", target.projectRoot,
          "--display-name", `${target.archivePlatform} installed smoke`,
          "--session-id", sessionId,
          "--cwd", target.projectRoot,
          "--idempotency-key", `${target.archivePlatform}-bind-1`,
          "--json",
        ], `${target.archivePlatform} CLI project bind`),
        `${target.archivePlatform} CLI project bind`,
      );
      if (bind.project.path !== resolve(target.projectRoot)) throw new Error("Installed CLI bound an unexpected project path.");

      const created = parseCliData<{ task: { id: string; title: string }; project: { id: string } }>(
        await runCli(cliPath, target.dataRoot, [
          "task", "create",
          "--session-id", sessionId,
          "--cwd", target.projectRoot,
          "--title", `${target.archivePlatform} installed task`,
          "--description", "Created by the installed package smoke test.",
          "--idempotency-key", `${target.archivePlatform}-create-1`,
          "--json",
        ], `${target.archivePlatform} CLI task create`),
        `${target.archivePlatform} CLI task create`,
      );
      taskId = created.task.id;
      if (created.project.id !== bind.project.id) throw new Error("Installed CLI created the task in an unexpected project.");

      const listed = parseCliData<Array<{ id: string; title: string }>>(
        await runCli(cliPath, target.dataRoot, ["task", "list", "--project-id", bind.project.id, "--json"], `${target.archivePlatform} CLI task list`),
        `${target.archivePlatform} CLI task list`,
      );
      if (!listed.some((task) => task.id === taskId && task.title === created.task.title)) {
        throw new Error("Installed CLI could not query its newly created task.");
      }
      const detail = parseCliData<{ sessions: Array<{ sessionId: string; cwd: string }> }>(
        await runCli(cliPath, target.dataRoot, ["task", "get", "--task-id", taskId, "--json"], `${target.archivePlatform} CLI task get`),
        `${target.archivePlatform} CLI task get`,
      );
      if (!detail.sessions.some((session) => session.sessionId === sessionId && session.cwd === resolve(target.projectRoot))) {
        throw new Error(`Installed task is missing exact session association ${sessionId} at ${resolve(target.projectRoot)}.`);
      }

      parseCliData<{ stopped: true }>(
        await runCli(cliPath, target.dataRoot, ["stop", "--json"], `${target.archivePlatform} CLI stop`),
        `${target.archivePlatform} CLI stop`,
      );
      await verifyRuntimeStopped(target.dataRoot, runtime);
    });
  });

  const toolCount = await verifyMcp(mcpPath, target.dataRoot, target.archivePlatform);
  return {
    archivePlatform: target.archivePlatform,
    hostPlatform: target.hostPlatform,
    hostLifecycleVerified: target.hostLifecycleVerified,
    taskId,
    toolCount,
  };
}

export async function runInstalledSmoke(workspaceRoot = process.cwd()): Promise<InstalledSmokeResult[]> {
  const results: InstalledSmokeResult[] = [];
  for (const target of getInstalledSmokeTargets(workspaceRoot)) {
    process.stdout.write(`[installed-smoke] ${target.archivePlatform}: extract and standalone CLI\n`);
    const result = await smokeTarget(workspaceRoot, target);
    results.push(result);
    process.stdout.write(`[installed-smoke] ${target.archivePlatform}: MCP tools/list (${result.toolCount} tools)\n`);
    if (!result.hostLifecycleVerified) {
      process.stdout.write(`[installed-smoke] ${target.archivePlatform}: JS bundle verified on ${target.hostPlatform}; native ${target.archivePlatform} host lifecycle not verified\n`);
    }
  }
  return results;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  const results = await runInstalledSmoke();
  process.stdout.write(`${JSON.stringify({ ok: true, results })}\n`);
}
