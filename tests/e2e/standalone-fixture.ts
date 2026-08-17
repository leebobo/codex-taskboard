import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

import { test as base, type Page } from "@playwright/test";

interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface StandaloneTask {
  id: string;
  key: string;
  title: string;
  version: number;
  visualColumnId: string;
  sessionIds: string[];
}

export interface StandaloneFixture {
  bootstrapUrl: string;
  projectPath: string;
  chooseNextDirectory(path: string): Promise<void>;
  cli(args: string[]): Promise<CliResult>;
  taskByTitle(title: string): Promise<StandaloneTask>;
}

const TEMP_PREFIX = "codex-taskboard-e2e-";
const PROCESS_TIMEOUT_MS = 30_000;
const STARTUP_TIMEOUT_MS = 15_000;
const SHUTDOWN_TIMEOUT_MS = 15_000;
const fixtureSessions = new WeakMap<StandaloneFixture, { origin: string; sessionCookie: string }>();

function assertOwnedRoot(root: string): void {
  const absolute = resolve(root);
  const temp = resolve(tmpdir());
  const child = relative(temp, absolute);
  if (child === ".." || child.startsWith(`..${sep}`) || isAbsolute(child) || !basename(absolute).startsWith(TEMP_PREFIX)) {
    throw new Error(`Refusing to remove unowned E2E root: ${absolute}`);
  }
}

function parseEnvelope<T>(result: CliResult): T {
  if (result.exitCode !== 0) {
    throw new Error(`Taskboard CLI failed (${result.exitCode}).\nstdout: ${result.stdout}\nstderr: ${result.stderr}`);
  }
  const parsed = JSON.parse(result.stdout) as { ok?: boolean; data?: T };
  if (parsed.ok !== true || parsed.data === undefined) throw new Error(`Taskboard CLI returned an invalid envelope: ${result.stdout}`);
  return parsed.data;
}

export function cliData<T>(result: CliResult): T {
  return parseEnvelope<T>(result);
}

export async function openStandaloneRoot(page: Page, standalone: StandaloneFixture): Promise<void> {
  await page.goto(new URL(standalone.bootstrapUrl).origin);
  await page.getByRole("button", { name: "刷新" }).waitFor();
}

export async function bindProjectFromBrowser(page: Page, standalone: StandaloneFixture, path: string): Promise<void> {
  const bindProject = page.getByRole("button", { name: "Bind project" });
  if (!await bindProject.isVisible()) await page.getByRole("button", { name: "Open project navigation" }).click();
  await standalone.chooseNextDirectory(path);
  await bindProject.click();
  const closeNavigation = page.getByRole("button", { name: "Close project navigation" });
  if (await closeNavigation.isVisible()) await closeNavigation.click();
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolveWait, reject) => {
    const onExit = () => {
      clearTimeout(timeout);
      resolveWait();
    };
    const timeout = setTimeout(() => {
      child.off("exit", onExit);
      reject(new Error(`E2E server pid=${child.pid ?? "unavailable"} did not exit within ${timeoutMs}ms.`));
    }, timeoutMs);
    child.once("exit", onExit);
  });
}

async function terminateExactChild(child: ChildProcess, label: string, timeoutMs = 2_000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const pid = child.pid;
  child.kill("SIGKILL");
  await waitForExit(child, timeoutMs).catch((error) => {
    throw new Error(`${label} exact child teardown failed (pid=${pid ?? "unavailable"}): ${error instanceof Error ? error.message : String(error)}`);
  });
}

interface FailedFixtureCleanupOperations {
  terminate(child: ChildProcess, label: string): Promise<void>;
  removeRoot(root: string): Promise<void>;
}

const failedFixtureCleanupOperations: FailedFixtureCleanupOperations = {
  terminate: terminateExactChild,
  removeRoot: async (root) => {
    assertOwnedRoot(root);
    await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  },
};

export async function cleanupFixtureAfterFailure(
  root: string,
  child: ChildProcess | undefined,
  operationError: unknown,
  label: string,
  operations: FailedFixtureCleanupOperations = failedFixtureCleanupOperations,
): Promise<never> {
  try {
    if (child) await operations.terminate(child, label);
  } catch (cleanupError) {
    throw new AggregateError([operationError, cleanupError], `${label} cleanup failed; evidence retained at ${root}.`);
  }
  try {
    await operations.removeRoot(root);
  } catch (cleanupError) {
    throw new AggregateError([operationError, cleanupError], `${label} evidence removal failed at ${root}.`);
  }
  throw operationError;
}

function runProcess(entry: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs = PROCESS_TIMEOUT_MS): Promise<CliResult> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, [entry, ...args], {
      env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Process timed out: ${entry} ${args.join(" ")}\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timeout);
      if (signal) reject(new Error(`Process exited after ${signal}: ${entry} ${args.join(" ")}`));
      else resolveRun({ exitCode: code ?? -1, stdout, stderr });
    });
  });
}

async function initializeGitProject(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
  const result = await new Promise<CliResult>((resolveRun, reject) => {
    const child = spawn("git", ["init", "--initial-branch=main", path], {
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`git init timed out after ${PROCESS_TIMEOUT_MS}ms: ${path}`));
    }, PROCESS_TIMEOUT_MS);
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timeout);
      resolveRun({ exitCode: code ?? -1, stdout, stderr });
    });
  });
  if (result.exitCode !== 0) throw new Error(`git init failed: ${result.stderr}`);
  await writeFile(resolve(path, "README.md"), "# E2E project\n", "utf8");
}

export function firstCompleteLine(buffer: string): string | null {
  return consumeCompleteLines(buffer).lines[0] ?? null;
}

export function consumeCompleteLines(buffer: string): { lines: string[]; remainder: string } {
  const newline = buffer.lastIndexOf("\n");
  if (newline < 0) return { lines: [], remainder: buffer };
  return {
    lines: buffer
      .slice(0, newline + 1)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
    remainder: buffer.slice(newline + 1),
  };
}

export function parseServerDescriptorLine(line: string): number {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch (error) {
    throw new Error(`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const descriptor = value && typeof value === "object" ? value as { port?: unknown } : {};
  if (!Number.isInteger(descriptor.port) || Number(descriptor.port) < 1 || Number(descriptor.port) > 65_535) {
    throw new Error("Descriptor did not include a valid port.");
  }
  return Number(descriptor.port);
}

export function startServerHarness(
  entry: string,
  harness: string,
  env: NodeJS.ProcessEnv,
  startupTimeoutMs = STARTUP_TIMEOUT_MS,
  teardownTimeoutMs = 2_000,
): Promise<{ child: ChildProcess; port: number }> {
  const child = spawn(process.execPath, [harness], {
    env,
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  return new Promise((resolveStart, reject) => {
    let stdout = "";
    let stderr = "";
    const descriptorDiagnostics: string[] = [];
    let settled = false;
    let timeout: ReturnType<typeof setTimeout>;
    child.stdout!.setEncoding("utf8");
    child.stderr!.setEncoding("utf8");
    const removeStartupListeners = () => {
      child.stdout!.off("data", onStdout);
      child.stderr!.off("data", onStderr);
      child.off("error", onError);
      child.off("exit", onExit);
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      removeStartupListeners();
      const startupError = error instanceof Error ? error : new Error(String(error));
      void terminateExactChild(child, "E2E server startup", teardownTimeoutMs).then(
        () => reject(startupError),
        (cleanupError) => reject(new AggregateError([startupError, cleanupError], "E2E server startup and exact cleanup both failed.")),
      );
    };
    const onStdout = (chunk: string) => {
      stdout += chunk;
      const frame = consumeCompleteLines(stdout);
      stdout = frame.remainder;
      for (const line of frame.lines) {
        try {
          const port = parseServerDescriptorLine(line);
          settled = true;
          clearTimeout(timeout);
          removeStartupListeners();
          resolveStart({ child, port });
          return;
        } catch (error) {
          descriptorDiagnostics.push(`${line}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    };
    const onStderr = (chunk: string) => { stderr += chunk; };
    const onError = (error: Error) => fail(error);
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      fail(new Error(`E2E server exited before startup (code=${code ?? "none"}, signal=${signal ?? "none"}).\ndescriptor diagnostics: ${descriptorDiagnostics.join(" | ") || "<none>"}\nstderr: ${stderr}`));
    };
    child.stdout!.on("data", onStdout);
    child.stderr!.on("data", onStderr);
    child.once("error", onError);
    child.once("exit", onExit);
    timeout = setTimeout(() => {
      fail(new Error(`E2E server did not start within ${startupTimeoutMs}ms.\ndescriptor diagnostics: ${descriptorDiagnostics.join(" | ") || "<none>"}\nstderr: ${stderr}`));
    }, startupTimeoutMs);
  });
}

function serverHarnessSource(serverEntry: string): string {
  return `
import { readdir, readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { startTaskboardLocalApp } from ${JSON.stringify(pathToFileURL(serverEntry).href)};

const queueRoot = process.env.TASKBOARD_E2E_DIALOG_QUEUE;
if (!queueRoot) throw new Error("TASKBOARD_E2E_DIALOG_QUEUE is required");

async function chooseFile() {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const files = (await readdir(queueRoot)).filter((name) => name.endsWith(".json")).sort();
    if (files.length > 0) {
      const selectionPath = resolve(queueRoot, files[0]);
      const selection = JSON.parse(await readFile(selectionPath, "utf8"));
      await rm(selectionPath, { force: true });
      return typeof selection.path === "string" && selection.path.length > 0 ? selection.path : null;
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 20));
  }
  throw new Error("E2E file-dialog selection timed out");
}

const running = await startTaskboardLocalApp({ chooseFile });
process.stdout.write(JSON.stringify(running.descriptor) + "\\n");
`;
}

async function createStandaloneFixture(workerIndex: number): Promise<{ fixture: StandaloneFixture; close(): Promise<void> }> {
  const serverEntry = process.env.TASKBOARD_E2E_SERVER_ENTRY;
  const cliEntry = process.env.TASKBOARD_E2E_CLI_ENTRY;
  if (!serverEntry || !cliEntry) {
    throw new Error("Real standalone E2E artifacts are unavailable; run-e2e must build and publish TASKBOARD_E2E_SERVER_ENTRY and TASKBOARD_E2E_CLI_ENTRY.");
  }
  const temporaryRoot = await mkdtemp(resolve(tmpdir(), `${TEMP_PREFIX}${workerIndex}-`));
  const dataRoot = resolve(temporaryRoot, "data");
  const queueRoot = resolve(dataRoot, "e2e-dialog-queue");
  const projectPath = resolve(temporaryRoot, "git-project");
  const directoryProject = resolve(temporaryRoot, "directory-project");
  const harness = resolve(temporaryRoot, "server-harness.mjs");
  await Promise.all([mkdir(queueRoot, { recursive: true }), mkdir(directoryProject, { recursive: true }), initializeGitProject(projectPath)]);
  await writeFile(harness, serverHarnessSource(resolve(serverEntry)), "utf8");
  const env = {
    ...process.env,
    PLUGIN_DATA: dataRoot,
    TASKBOARD_MCP_DISABLED: "1",
    TASKBOARD_E2E_DIALOG_QUEUE: queueRoot,
  };
  let serverChild: ChildProcess | undefined;
  let closed = false;
  let queueSequence = 0;
  try {
    const started = await startServerHarness(resolve(serverEntry), harness, env);
    serverChild = started.child;
    const cli = (args: string[]) => runProcess(resolve(cliEntry), args, env);
    const firstOpen = parseEnvelope<{ url: string }>(await cli(["open", "--json"]));
    const sessionOpen = parseEnvelope<{ url: string }>(await cli(["open", "--json"]));
    const sessionResponse = await fetch(sessionOpen.url, { redirect: "manual", signal: AbortSignal.timeout(5_000) });
    const setCookie = sessionResponse.headers.get("set-cookie");
    const sessionCookie = setCookie?.split(";", 1)[0]?.split("=", 2)[1];
    if (sessionResponse.status !== 303 || !sessionCookie) throw new Error("Could not establish the worker browser session.");
    const origin = new URL(firstOpen.url).origin;
    const fixture: StandaloneFixture = {
      bootstrapUrl: firstOpen.url,
      projectPath,
      chooseNextDirectory: async (path) => {
        queueSequence += 1;
        await writeFile(resolve(queueRoot, `${String(queueSequence).padStart(6, "0")}.json`), JSON.stringify({ path }), { encoding: "utf8", flag: "wx" });
      },
      cli,
      taskByTitle: async (title) => {
        const projects = parseEnvelope<Array<{ id: string }>>(await cli(["project", "list", "--json"]));
        for (const project of projects) {
          const tasks = parseEnvelope<StandaloneTask[]>(await cli(["task", "list", "--project-id", project.id, "--json"]));
          const task = tasks.find((item) => item.title === title);
          if (task) return task;
        }
        throw new Error(`Task was not found: ${title}`);
      },
    };
    fixtureSessions.set(fixture, { origin, sessionCookie });
    return {
      fixture,
      close: async () => {
        if (closed) return;
        closed = true;
        let stopError: unknown;
        try {
          const result = await cli(["stop", "--json"]);
          if (result.exitCode !== 0) throw new Error(`stop failed: ${result.stdout}\n${result.stderr}`);
          await waitForExit(serverChild!, SHUTDOWN_TIMEOUT_MS);
        } catch (error) {
          stopError = error;
          await cleanupFixtureAfterFailure(temporaryRoot, serverChild, stopError, "E2E server shutdown");
        }
        assertOwnedRoot(temporaryRoot);
        await rm(temporaryRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        if (stopError) throw stopError;
      },
    };
  } catch (error) {
    return cleanupFixtureAfterFailure(temporaryRoot, serverChild, error, "E2E fixture setup");
  }
}

type WorkerFixtures = { standalone: StandaloneFixture };
type TestFixtures = { authenticatedStandalone: void };

export const test = base.extend<TestFixtures, WorkerFixtures>({
  standalone: [async ({}, use, workerInfo) => {
    const running = await createStandaloneFixture(workerInfo.workerIndex);
    await use(running.fixture);
    await running.close();
  }, { scope: "worker" }],
  authenticatedStandalone: [async ({ context, standalone }, use) => {
    const session = fixtureSessions.get(standalone);
    if (!session) throw new Error("Standalone browser session metadata is unavailable.");
    await context.addCookies([{
      name: "taskboard_session",
      value: session.sessionCookie,
      url: session.origin,
      httpOnly: true,
      sameSite: "Strict",
    }]);
    await use();
  }, { auto: true }],
});

export { expect } from "@playwright/test";
