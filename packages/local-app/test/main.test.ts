import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { getDataPaths } from "../../platform/src/index.js";
import {
  runTaskboardLocalAppEntry,
  startTaskboardLocalApp,
  type RunningTaskboardLocalApp,
} from "../src/main.js";
import { acquireRuntimeLaunchLease, readRuntime, stopRuntime } from "../src/runtime.js";

async function waitUntil(check: () => Promise<boolean>, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!await check()) {
    if (Date.now() >= deadline) throw new Error("WAIT_TIMEOUT");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePending) => {
    resolve = resolvePending;
  });
  return { promise, resolve };
}

describe("production local app startup", () => {
  let root: string | undefined;
  let running: RunningTaskboardLocalApp | undefined;

  afterEach(async () => {
    await running?.close();
    running = undefined;
    if (root) await rm(root, { recursive: true, force: true });
    root = undefined;
  });

  it("does not open the application when child launch lease acquisition fails", async () => {
    root = await mkdtemp(join(tmpdir(), "taskboard-entry-"));
    const paths = getDataPaths("win32", { PLUGIN_DATA: root });
    const leaseError = new Error("RUNTIME_LAUNCH_LEASE_REVOKED");
    const startApplication = vi.fn(async () => { throw new Error("application must not start"); });

    await expect(runTaskboardLocalAppEntry({
      env: { TASKBOARD_LAUNCH_ATTEMPT_ID: "11111111-1111-4111-8111-111111111111" },
      paths,
      platform: "win32",
      acquireLaunchLease: async () => { throw leaseError; },
      startApplication,
    })).rejects.toBe(leaseError);

    expect(startApplication).not.toHaveBeenCalled();
  });

  it("does not open the application when the broker identity differs from the child identity", async () => {
    root = await mkdtemp(join(tmpdir(), "taskboard-entry-identity-"));
    const paths = getDataPaths("win32", { PLUGIN_DATA: root });
    const attemptId = "11111111-1111-4111-8111-111111111111";
    const pendingPath = join(root, `runtime.launch-${attemptId}.pending`);
    const brokerClaimPath = join(root, `runtime.launch-${attemptId}.broker.json`);
    const claimPath = join(root, `runtime.launch-${attemptId}.claim.json`);
    const leasePath = join(root, `runtime.launch-${attemptId}.lease`);
    await writeFile(pendingPath, `${JSON.stringify({ attemptId, status: "pending" })}\n`, "utf8");
    await writeFile(brokerClaimPath, `${JSON.stringify({
      attemptId,
      pid: process.pid,
      creationIdentity: "win32:638908704000000000",
      createdAt: "2026-08-15T08:00:00.000Z",
    })}\n`, "utf8");
    const getProcessIdentity = vi.fn(async () => "win32:638908704000000999");
    const startApplication = vi.fn(async () => { throw new Error("application must not start"); });

    await expect(runTaskboardLocalAppEntry({
      env: {
        TASKBOARD_LAUNCH_ATTEMPT_ID: attemptId,
        TASKBOARD_LAUNCH_BROKER_CLAIM: "1",
        TASKBOARD_LAUNCH_DEADLINE_MS: String(Date.now() + 1_000),
      },
      paths,
      platform: "win32",
      acquireLaunchLease: (options) => acquireRuntimeLaunchLease({
        ...options,
        getProcessIdentity,
      }),
      startApplication,
    })).rejects.toThrow("RUNTIME_LAUNCH_BROKER_IDENTITY_MISMATCH");

    expect(getProcessIdentity).toHaveBeenCalledOnce();
    expect(getProcessIdentity).toHaveBeenCalledWith(process.pid, expect.any(AbortSignal));
    expect(startApplication).not.toHaveBeenCalled();
    await expect(readFile(brokerClaimPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(claimPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(leasePath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("aborts and awaits an in-flight identity probe after broker revocation", async () => {
    root = await mkdtemp(join(tmpdir(), "taskboard-entry-revoked-identity-"));
    const paths = getDataPaths("win32", { PLUGIN_DATA: root });
    const attemptId = "11111111-1111-4111-8111-111111111111";
    const pendingPath = join(root, `runtime.launch-${attemptId}.pending`);
    const brokerClaimPath = join(root, `runtime.launch-${attemptId}.broker.json`);
    const claimPath = join(root, `runtime.launch-${attemptId}.claim.json`);
    const leasePath = join(root, `runtime.launch-${attemptId}.lease`);
    await writeFile(pendingPath, `${JSON.stringify({ attemptId, status: "pending" })}\n`, "utf8");

    const identityStarted = deferred<void>();
    const identityAborted = deferred<unknown>();
    const settleIdentity = deferred<void>();
    const identityError = new Error("IDENTITY_PROBE_ABORTED");
    let identitySignal: AbortSignal | undefined;
    let entrySettled = false;
    const getProcessIdentity = vi.fn((_pid: number, signal?: AbortSignal) => {
      identitySignal = signal;
      identityStarted.resolve(undefined);
      return new Promise<string | null>((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          identityAborted.resolve(signal.reason);
          void settleIdentity.promise.then(() => reject(identityError));
        }, { once: true });
      });
    });
    const revokeDuringBrokerWait = vi.fn(async () => {
      await rm(pendingPath, { force: true });
    });
    const startApplication = vi.fn(async () => { throw new Error("application must not start"); });

    const entryOutcome = runTaskboardLocalAppEntry({
      env: {
        TASKBOARD_LAUNCH_ATTEMPT_ID: attemptId,
        TASKBOARD_LAUNCH_BROKER_CLAIM: "1",
        TASKBOARD_LAUNCH_DEADLINE_MS: String(Date.now() + 1_000),
      },
      paths,
      platform: "win32",
      acquireLaunchLease: (options) => acquireRuntimeLaunchLease({
        ...options,
        getProcessIdentity,
        sleep: revokeDuringBrokerWait,
      }),
      startApplication,
    }).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    ).finally(() => {
      entrySettled = true;
    });

    await identityStarted.promise;
    const abortReason = await identityAborted.promise;
    expect(entrySettled).toBe(false);
    expect(identitySignal?.aborted).toBe(true);
    expect(abortReason).toMatchObject({ message: "RUNTIME_LAUNCH_LEASE_REVOKED" });

    settleIdentity.resolve(undefined);
    const outcome = await entryOutcome;
    expect(outcome).toMatchObject({
      ok: false,
      error: { message: "RUNTIME_LAUNCH_LEASE_REVOKED" },
    });
    expect(revokeDuringBrokerWait).toHaveBeenCalledOnce();
    expect(getProcessIdentity).toHaveBeenCalledWith(process.pid, expect.any(AbortSignal));
    expect(startApplication).not.toHaveBeenCalled();
    for (const artifact of [pendingPath, brokerClaimPath, claimPath, leasePath]) {
      await expect(readFile(artifact, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    }
  });

  it("publishes a runtime descriptor and stops through the production runtime controller", async () => {
    root = await mkdtemp(join(tmpdir(), "taskboard-main-"));
    const paths = getDataPaths("win32", { PLUGIN_DATA: root });
    running = await startTaskboardLocalApp({
      paths,
      platform: "win32",
      uiHtml: "<!doctype html><title>Production test</title>",
      chooseFile: async () => null,
      installSignalHandlers: false,
    });

    expect(await readRuntime(paths, "win32")).toEqual(running.descriptor);
    await stopRuntime({
      paths,
      platform: "win32",
      processExists: async () => true,
    });
    await waitUntil(async () => await readRuntime(paths, "win32") === null);
    expect(await readRuntime(paths, "win32")).toBeNull();
  });

  it("uses the graceful close path after fifteen idle minutes with no clients or requests", async () => {
    root = await mkdtemp(join(tmpdir(), "taskboard-idle-"));
    const paths = getDataPaths("win32", { PLUGIN_DATA: root });
    let timestamp = Date.parse("2026-08-15T00:00:00.000Z");
    running = await startTaskboardLocalApp({
      paths,
      platform: "win32",
      uiHtml: "<!doctype html><title>Idle test</title>",
      chooseFile: async () => null,
      installSignalHandlers: false,
      now: () => timestamp,
      idleTimeoutMs: 15 * 60 * 1_000,
      idleCheckIntervalMs: 5,
    });
    timestamp += 15 * 60 * 1_000;

    await waitUntil(async () => await readRuntime(paths, "win32") === null);
    expect(await readRuntime(paths, "win32")).toBeNull();
  });
});
