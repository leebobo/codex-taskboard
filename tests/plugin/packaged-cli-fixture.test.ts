import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { RuntimeDescriptor } from "../../packages/local-app/src/runtime.js";
import {
  createPackagedCliFixtureLifecycle,
  type PackagedCliResult,
  runPackagedCli,
} from "./packaged-cli-fixture.js";

const roots: string[] = [];

function descriptor(): RuntimeDescriptor {
  return {
    pid: 44_321,
    port: 43_210,
    instanceId: "owned-instance",
    controlCredential: "owned-control-credential",
    startedAt: "2026-08-16T10:00:00.000Z",
  };
}

async function fixtureRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "codex-taskboard-packaged-cli-"));
  roots.push(root);
  return root;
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

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("packaged CLI fixture lifecycle", () => {
  it("force-terminates the exact CLI child when graceful termination is ignored", async () => {
    const temporaryRoot = await fixtureRoot();
    const shimPath = resolve(temporaryRoot, "stubborn-cli.mjs");
    await writeFile(shimPath, [
      'process.stdout.write("STUBBORN_STDOUT\\n");',
      'process.stderr.write("STUBBORN_STDERR\\n");',
      'if (process.platform !== "win32") process.on("SIGTERM", () => undefined);',
      "setInterval(() => undefined, 1_000);",
    ].join("\n"));
    const signals: NodeJS.Signals[] = [];
    let childPid = 0;

    const failure = await runPackagedCli(shimPath, temporaryRoot, [], {
      timeoutMs: 250,
      gracefulCloseTimeoutMs: 100,
      forcedCloseTimeoutMs: 2_000,
      signalChild: (child, signal) => {
        childPid = child.pid ?? 0;
        signals.push(signal);
        if (process.platform === "win32" && signal === "SIGTERM") return true;
        return child.kill(signal);
      },
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect(childPid).toBeGreaterThan(0);
    expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect((failure as Error).message).toContain(`pid=${childPid}`);
    expect((failure as Error).message).toContain("SIGTERM -> SIGKILL");
    expect((failure as Error).message).toContain("STUBBORN_STDOUT");
    expect((failure as Error).message).toContain("STUBBORN_STDERR");
    expect(processExists(childPid)).toBe(false);
  });

  it("retains the owned descriptor after an open failure and preserves files when shutdown is unverified", async () => {
    const temporaryRoot = await fixtureRoot();
    const runtime = descriptor();
    const runCli = vi.fn(async (_cliPath: string, _dataRoot: string, args: string[]): Promise<PackagedCliResult> => {
      if (args[0] === "open") {
        throw new Error("Packaged CLI timed out.\nstdout: OPEN_STDOUT\nstderr: OPEN_STDERR");
      }
      return { exitCode: 0, stdout: "STOP_STDOUT", stderr: "STOP_STDERR" };
    });
    const removeTemporaryRoot = vi.fn(async () => undefined);
    let now = 0;
    const fixture = createPackagedCliFixtureLifecycle({
      temporaryRoot,
      extractionRoot: resolve(temporaryRoot, "extracted"),
      dataRoot: resolve(temporaryRoot, "data"),
      cliPath: resolve(temporaryRoot, "extracted", "codex-taskboard", "dist", "taskboard", "cli.js"),
      runCli,
      readDescriptor: async () => runtime,
      observeRuntime: async () => "same-instance",
      removeTemporaryRoot,
      now: () => now,
      sleep: async (milliseconds) => { now += milliseconds; },
      shutdownTimeoutMs: 20,
    });

    await expect(fixture.cli(["open", "--json"])).rejects.toThrow("OPEN_STDOUT");
    const firstClose = fixture.close();
    const secondClose = fixture.close();
    expect(secondClose).toBe(firstClose);
    const failure = await firstClose.catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain(temporaryRoot);
    expect((failure as Error).message).toContain(`pid=${runtime.pid}`);
    expect((failure as Error).message).toContain(`instance=${runtime.instanceId}`);
    expect((failure as Error).message).toContain("OPEN_STDERR");
    expect((failure as Error).message).toContain("STOP_STDOUT");
    expect((failure as Error).message).toContain("STOP_STDERR");
    expect(runCli.mock.calls.filter((call) => call[2][0] === "stop")).toHaveLength(1);
    expect(removeTemporaryRoot).not.toHaveBeenCalled();
  });

  it("waits for an owned runtime descriptor that appears after a cold open", async () => {
    const temporaryRoot = await fixtureRoot();
    const runtime = descriptor();
    const removeTemporaryRoot = vi.fn(async () => undefined);
    const readDescriptor = vi.fn(async () => readDescriptor.mock.calls.length >= 3 ? runtime : null);
    let now = 0;
    const sleep = vi.fn(async (milliseconds: number) => { now += milliseconds; });
    const fixture = createPackagedCliFixtureLifecycle({
      temporaryRoot,
      extractionRoot: resolve(temporaryRoot, "extracted"),
      dataRoot: resolve(temporaryRoot, "data"),
      cliPath: resolve(temporaryRoot, "extracted", "cli.js"),
      runCli: async () => ({ exitCode: 0, stdout: "stopped", stderr: "" }),
      readDescriptor,
      observeRuntime: async () => "exited",
      removeTemporaryRoot,
      now: () => now,
      sleep,
      shutdownTimeoutMs: 200,
    });

    await expect(fixture.close()).resolves.toBeUndefined();
    expect(readDescriptor).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(removeTemporaryRoot).toHaveBeenCalledWith(temporaryRoot);
  });

  it("preserves the fixture after the descriptor polling deadline expires", async () => {
    const temporaryRoot = await fixtureRoot();
    const removeTemporaryRoot = vi.fn(async () => undefined);
    const runCli = vi.fn(async (): Promise<PackagedCliResult> => ({ exitCode: 0, stdout: "", stderr: "" }));
    const readDescriptor = vi.fn(async () => null);
    let now = 0;
    const sleep = vi.fn(async (milliseconds: number) => { now += milliseconds; });
    const fixture = createPackagedCliFixtureLifecycle({
      temporaryRoot,
      extractionRoot: resolve(temporaryRoot, "extracted"),
      dataRoot: resolve(temporaryRoot, "data"),
      cliPath: resolve(temporaryRoot, "extracted", "cli.js"),
      runCli,
      readDescriptor,
      observeRuntime: async () => "exited",
      removeTemporaryRoot,
      now: () => now,
      sleep,
      shutdownTimeoutMs: 100,
    });

    await expect(fixture.close()).rejects.toThrow(/descriptor.*preserved/i);
    expect(readDescriptor).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(runCli).not.toHaveBeenCalled();
    expect(removeTemporaryRoot).not.toHaveBeenCalled();
  });

  it("preserves the fixture when the owned descriptor is invalid", async () => {
    const temporaryRoot = await fixtureRoot();
    const removeTemporaryRoot = vi.fn(async () => undefined);
    const runCli = vi.fn(async (): Promise<PackagedCliResult> => ({ exitCode: 0, stdout: "", stderr: "" }));
    const fixture = createPackagedCliFixtureLifecycle({
      temporaryRoot,
      extractionRoot: resolve(temporaryRoot, "extracted"),
      dataRoot: resolve(temporaryRoot, "data"),
      cliPath: resolve(temporaryRoot, "extracted", "cli.js"),
      runCli,
      readDescriptor: async () => ({ ...descriptor(), instanceId: ["forged-instance"] } as unknown as RuntimeDescriptor),
      observeRuntime: async () => "exited",
      removeTemporaryRoot,
      shutdownTimeoutMs: 0,
    });

    await expect(fixture.close()).rejects.toThrow(/descriptor.*preserved/i);
    expect(runCli).not.toHaveBeenCalled();
    expect(removeTemporaryRoot).not.toHaveBeenCalled();
  });

  it("does not confuse a reused pid with the owned instance", async () => {
    const temporaryRoot = await fixtureRoot();
    const runtime = descriptor();
    const removeTemporaryRoot = vi.fn(async () => undefined);
    const fixture = createPackagedCliFixtureLifecycle({
      temporaryRoot,
      extractionRoot: resolve(temporaryRoot, "extracted"),
      dataRoot: resolve(temporaryRoot, "data"),
      cliPath: resolve(temporaryRoot, "extracted", "cli.js"),
      runCli: async () => ({ exitCode: 0, stdout: "stopped", stderr: "" }),
      readDescriptor: async () => runtime,
      observeRuntime: async () => "different-instance",
      removeTemporaryRoot,
    });

    await expect(fixture.close()).resolves.toBeUndefined();
    expect(removeTemporaryRoot).toHaveBeenCalledWith(temporaryRoot);
    await expect(fixture.close()).resolves.toBeUndefined();
    expect(removeTemporaryRoot).toHaveBeenCalledOnce();
  });
});
