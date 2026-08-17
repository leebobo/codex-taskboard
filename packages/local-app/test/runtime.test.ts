import {
  link as fsLink,
  lstat as fsLstat,
  mkdir as fsMkdir,
  mkdtemp,
  open as fsOpen,
  readFile,
  readdir,
  rename as fsRename,
  rm,
  stat as fsStat,
  utimes,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { getDataPaths, type DirectCommand } from "../../platform/src/index.js";
import {
  acquireRuntimeLaunchLease,
  readRuntime,
  removeRuntime,
  startOrReuseServer,
  stopRuntime,
  verifyRuntime,
  writeRuntime,
  type OwnedProcessClaim,
  type RuntimeControllerOptions,
  type RuntimeDescriptor,
  type RuntimeFileSystem,
  type RuntimeLaunchAttempt,
  type RuntimeSpawnedProcess
} from "../src/index.js";

function runtimeDescriptor(overrides: Partial<RuntimeDescriptor> = {}): RuntimeDescriptor {
  return {
    pid: 42,
    port: 40123,
    instanceId: "instance-a",
    controlCredential: "control-secret",
    startedAt: "2026-08-15T08:00:00.000Z",
    ...overrides
  };
}

function ownedProcessClaim(
  attempt: Pick<RuntimeLaunchAttempt, "attemptId">,
  overrides: Partial<OwnedProcessClaim> = {},
): OwnedProcessClaim {
  return {
    attemptId: attempt.attemptId,
    pid: 84,
    creationIdentity: "win32:638908704000000000",
    createdAt: "2026-08-15T08:00:00.000Z",
    ...overrides,
  };
}

function runtimeLaunchAttempt(root = "D:\\taskboard-data"): RuntimeLaunchAttempt {
  const attemptId = "11111111-1111-4111-8111-111111111111";
  return {
    attemptId,
    pendingPath: join(root, `runtime.launch-${attemptId}.pending`),
    brokerClaimPath: join(root, `runtime.launch-${attemptId}.broker.json`),
    claimPath: join(root, `runtime.launch-${attemptId}.claim.json`),
    leasePath: join(root, `runtime.launch-${attemptId}.lease`),
  };
}

function runtimeLaunchAttemptWithId(root: string, attemptId: string): RuntimeLaunchAttempt {
  return {
    attemptId,
    pendingPath: join(root, `runtime.launch-${attemptId}.pending`),
    brokerClaimPath: join(root, `runtime.launch-${attemptId}.broker.json`),
    claimPath: join(root, `runtime.launch-${attemptId}.claim.json`),
    leasePath: join(root, `runtime.launch-${attemptId}.lease`),
  };
}

async function seedAcquiredLaunchClaim(
  root: string,
  attemptId: string,
  overrides: Partial<OwnedProcessClaim> = {},
): Promise<{ attempt: RuntimeLaunchAttempt; claim: OwnedProcessClaim }> {
  const attempt = runtimeLaunchAttemptWithId(root, attemptId);
  const claim = ownedProcessClaim(attempt, overrides);
  await writeFile(attempt.pendingPath, `${JSON.stringify({ attemptId, status: "pending" })}\n`, "utf8");
  await writeFile(attempt.claimPath, `${JSON.stringify(claim)}\n`, "utf8");
  await fsLink(attempt.pendingPath, attempt.leasePath);
  return { attempt, claim };
}

async function withDataPaths<T>(run: (paths: ReturnType<typeof getDataPaths>) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), "taskboard-runtime-"));
  try {
    return await run(getDataPaths("win32", { PLUGIN_DATA: root }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function runtimeFileSystem(overrides: Partial<RuntimeFileSystem> = {}): RuntimeFileSystem {
  return {
    link: (existingPath, newPath) => fsLink(existingPath, newPath),
    lstat: (path) => fsLstat(path),
    mkdir: (path, config) => fsMkdir(path, config),
    open: (path, flags, mode) => fsOpen(path, flags, mode),
    readFile: (path, encoding) => readFile(path, encoding),
    readdir: (path) => readdir(path),
    rename: (oldPath, newPath) => fsRename(oldPath, newPath),
    rm: (path, config) => rm(path, config),
    stat: (path) => fsStat(path),
    writeFile: (path, data, config) => writeFile(path, data, config),
    ...overrides,
  };
}

async function publishWindowsLaunchClaim(
  paths: ReturnType<typeof getDataPaths>,
  overrides: Partial<OwnedProcessClaim> = {},
): Promise<OwnedProcessClaim> {
  const pendingName = (await readdir(paths.root)).find((name) => /^runtime\.launch-.+\.pending$/.test(name));
  if (!pendingName) throw new Error("Launch pending token was not created.");
  const pendingPath = join(paths.root, pendingName);
  const pending = JSON.parse(await readFile(pendingPath, "utf8")) as { attemptId: string };
  const attempt = runtimeLaunchAttemptWithId(paths.root, pending.attemptId);
  const claim = ownedProcessClaim({ attemptId: pending.attemptId }, overrides);
  await writeFile(attempt.claimPath, JSON.stringify(claim), "utf8");
  await fsLink(attempt.pendingPath, attempt.leasePath);
  return claim;
}

function observedDeferred<T>(): {
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
  outcome: Promise<{ ok: true; value: T } | { ok: false; error: unknown }>;
} {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const pending = new Promise<T>((resolvePending, rejectPending) => {
    resolve = resolvePending;
    reject = rejectPending;
  });
  const outcome = pending.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  return { resolve, reject, outcome };
}

function options(overrides: Partial<RuntimeControllerOptions> = {}): RuntimeControllerOptions {
  const paths = getDataPaths("win32", { PLUGIN_DATA: "D:\\taskboard-data" });
  const descriptor = runtimeDescriptor();
  return {
    paths,
    serverEntry: "D:\\taskboard\\server.js",
    platform: "win32",
    readDescriptor: async () => descriptor,
    processExists: async () => true,
    healthCheck: async () => ({ instanceId: descriptor.instanceId }),
    acquireLock: async () => ({ release: async () => undefined }),
    removeStaleDescriptor: async () => undefined,
    createLaunchAttempt: async () => runtimeLaunchAttempt(),
    listLaunchAttempts: async () => [],
    revokeLaunchAttempt: async () => undefined,
    removeLaunchClaim: async () => undefined,
    readLaunchLease: async () => false,
    spawnServer: async (attempt) => ownedProcessClaim(attempt),
    waitForReady: async () => runtimeDescriptor({ pid: 84, instanceId: "instance-b" }),
    ...overrides
  };
}

describe("runtime descriptors", () => {
  it("round-trips a valid descriptor and ignores malformed state", async () => {
    await withDataPaths(async (paths) => {
      const descriptor = runtimeDescriptor();
      await writeRuntime(paths, descriptor, "win32");
      await expect(readRuntime(paths, "win32")).resolves.toEqual(descriptor);

      await writeFile(paths.runtime, JSON.stringify({ ...descriptor, port: 0 }), "utf8");
      await expect(readRuntime(paths, "win32")).resolves.toBeNull();
    });
  });

  it("rejects a Windows runtime path outside the Taskboard data root", async () => {
    await withDataPaths(async (paths) => {
      const escaped = { ...paths, runtime: join(paths.root, "..", "runtime.json") };
      await expect(writeRuntime(escaped, runtimeDescriptor(), "win32"))
        .rejects.toThrow("RUNTIME_PATH_OUTSIDE_DATA_ROOT");
    });
  });

  it("writes macOS runtime credentials with owner-only permissions", async () => {
    let writtenMode: number | undefined;
    const filesystem: RuntimeFileSystem = {
      link: async () => undefined,
      lstat: async () => ({ dev: 1, ino: 1, size: 1, mtimeMs: 1 }),
      mkdir: async () => undefined,
      open: async () => ({
        close: async () => undefined,
        writeFile: async () => undefined
      }),
      readFile: async () => "",
      readdir: async () => [],
      rename: async () => undefined,
      rm: async () => undefined,
      stat: async () => ({ dev: 1, ino: 1, size: 1, mtimeMs: 1 }),
      writeFile: async (_path, _data, options) => { writtenMode = options.mode; }
    };
    const paths = getDataPaths("darwin", { PLUGIN_DATA: "/tmp/taskboard-data" });
    await writeRuntime(paths, runtimeDescriptor(), "darwin", filesystem);
    expect(writtenMode).toBe(0o600);
  });

  it("removes only the descriptor for the expected instance", async () => {
    await withDataPaths(async (paths) => {
      await writeRuntime(paths, runtimeDescriptor(), "win32");
      await expect(removeRuntime(paths, "instance-b", "win32")).resolves.toBe(false);
      await expect(readRuntime(paths, "win32")).resolves.toMatchObject({ instanceId: "instance-a" });
      await expect(removeRuntime(paths, "instance-a", "win32")).resolves.toBe(true);
      await expect(readRuntime(paths, "win32")).resolves.toBeNull();
    });
  });
});

describe("single-instance startup", () => {
  it("reuses only a descriptor whose pid and instance challenge are healthy", async () => {
    const descriptor = runtimeDescriptor({ pid: 42, instanceId: "instance-a" });
    const result = await startOrReuseServer(options({
      readDescriptor: async () => descriptor,
      processExists: async (pid) => pid === 42,
      healthCheck: async () => ({ instanceId: "instance-a" }),
      spawnServer: async () => { throw new Error("must not spawn"); }
    }));
    expect(result).toEqual({ status: "reused", descriptor });
  });

  it("requires both the pid and instance challenge to match", async () => {
    const descriptor = runtimeDescriptor();
    await expect(verifyRuntime(descriptor, options({
      processExists: async () => false,
      healthCheck: async () => ({ instanceId: descriptor.instanceId })
    }))).resolves.toBe(false);
    await expect(verifyRuntime(descriptor, options({
      processExists: async () => true,
      healthCheck: async () => ({ instanceId: "another-instance" })
    }))).resolves.toBe(false);
  });

  it("replaces stale state without terminating the recorded pid", async () => {
    let spawned = 0;
    let staleRemovals = 0;
    const result = await startOrReuseServer(options({
      processExists: async () => true,
      healthCheck: async () => ({ instanceId: "different" }),
      removeStaleDescriptor: async () => { staleRemovals += 1; },
      spawnServer: async (attempt) => { spawned += 1; return ownedProcessClaim(attempt); }
    }));
    expect(spawned).toBe(1);
    expect(staleRemovals).toBe(1);
    expect(result.status).toBe("started");
  });

  it("rejects a foreign ready descriptor and terminates only the exact spawned pid", async () => {
    const foreignDescriptor = runtimeDescriptor({ pid: 85, instanceId: "foreign-instance" });
    const livePids = new Set([84, 85]);
    let descriptorReads = 0;
    const terminateProcess = vi.fn(async (claim: OwnedProcessClaim) => { livePids.delete(claim.pid); });
    const removeDescriptorIfMatching = vi.fn(async () => true);

    const failure = await startOrReuseServer(options({
      readDescriptor: async () => ++descriptorReads >= 3 ? foreignDescriptor : null,
      processExists: async (pid) => livePids.has(pid),
      spawnServer: async (attempt) => ownedProcessClaim(attempt),
      getProcessIdentity: async (pid) => livePids.has(pid) ? "win32:638908704000000000" : null,
      waitForReady: async () => foreignDescriptor,
      terminateProcess,
      removeDescriptorIfMatching,
      sleep: async () => undefined,
    })).catch((error: unknown) => error);

    expect(failure).toMatchObject({
      message: "RUNTIME_PID_MISMATCH",
      spawnedPid: 84,
      descriptorPid: 85,
    });
    expect(terminateProcess).toHaveBeenCalledOnce();
    expect(terminateProcess).toHaveBeenCalledWith(
      expect.objectContaining({ pid: 84, creationIdentity: "win32:638908704000000000" }),
      expect.any(AbortSignal),
    );
    expect(livePids.has(84)).toBe(false);
    expect(livePids.has(85)).toBe(true);
    expect(removeDescriptorIfMatching).not.toHaveBeenCalled();
  });

  it("uses an independent cleanup budget after readiness exhausts the startup deadline", async () => {
    const startupError = new Error("RUNTIME_START_TIMEOUT");
    const ownedDescriptor = runtimeDescriptor({ pid: 84, instanceId: "owned-instance" });
    let now = 0;
    let alive = true;
    let descriptorReads = 0;
    const terminateProcess = vi.fn(async (claim: OwnedProcessClaim) => {
      expect(claim.pid).toBe(84);
      alive = false;
    });
    const removeDescriptorIfMatching = vi.fn(async () => true);

    const failure = await startOrReuseServer(options({
      startupTimeoutMs: 10,
      stopTimeoutMs: 20,
      now: () => now,
      readDescriptor: async () => ++descriptorReads >= 2 ? ownedDescriptor : null,
      processExists: async (pid) => pid === 84 && alive,
      spawnServer: async (attempt) => ownedProcessClaim(attempt),
      getProcessIdentity: async () => alive ? "win32:638908704000000000" : null,
      waitForReady: async () => {
        now = 10;
        throw startupError;
      },
      terminateProcess,
      removeDescriptorIfMatching,
      sleep: async (milliseconds) => { now += milliseconds; },
    })).catch((error: unknown) => error);

    expect(failure).toBe(startupError);
    expect(terminateProcess).toHaveBeenCalledWith(
      expect.objectContaining({ pid: 84 }),
      expect.any(AbortSignal),
    );
    expect(removeDescriptorIfMatching).toHaveBeenCalledWith("owned-instance");
    expect(alive).toBe(false);
    expect(now).toBe(10);
  });

  it("revokes the launch lease before releasing the lock when a child arrives after both budgets", async () => {
    await withDataPaths(async (paths) => {
      const events: string[] = [];
      let childOutcome: Promise<OwnedProcessClaim> | undefined;
      let serviceStarts = 0;

      const failure = await startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        startupTimeoutMs: 10,
        stopTimeoutMs: 10,
        pollIntervalMs: 1,
        readDescriptor: async () => null,
        processExists: async () => false,
        acquireLock: async () => ({ release: async () => { events.push("release"); } }),
        spawnServer: (attempt) => {
          childOutcome = (async () => {
            await new Promise((resolve) => setTimeout(resolve, 40));
            const claim = await acquireRuntimeLaunchLease({
              paths,
              platform: "win32",
              attemptId: attempt.attemptId,
              getProcessIdentity: async () => "win32:638908704000000000",
            });
            serviceStarts += 1;
            return claim;
          })();
          return childOutcome;
        },
        waitForReady: async () => { throw new Error("late child must not reach readiness"); },
      }).catch((error: unknown) => error);

      expect(failure).toMatchObject({ message: "RUNTIME_START_TIMEOUT" });
      expect(events).toEqual(["release"]);
      expect(childOutcome).toBeDefined();
      await expect(childOutcome!).rejects.toThrow("RUNTIME_LAUNCH_LEASE_REVOKED");
      expect(serviceStarts).toBe(0);
      expect((await readdir(paths.root)).filter((name) => name.startsWith("runtime.launch-"))).toEqual([]);
      await expect(readFile(paths.runtime, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    });
  });

  it("stops an exact persisted claim before launching a replacement", async () => {
    await withDataPaths(async (paths) => {
      const persistedId = "22222222-2222-4222-8222-222222222222";
      const { claim } = await seedAcquiredLaunchClaim(paths.root, persistedId, { pid: 71 });
      const events: string[] = [];
      let persistedAlive = true;
      let launches = 0;

      const result = await startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        readDescriptor: async () => null,
        processExists: async () => false,
        healthCheck: async () => null,
        getProcessIdentity: async (pid) => pid === claim.pid && persistedAlive
          ? claim.creationIdentity
          : null,
        terminateProcess: async (owned) => {
          expect(owned).toEqual(claim);
          events.push("terminate-persisted");
          persistedAlive = false;
        },
        spawnServer: async (attempt) => {
          expect(persistedAlive).toBe(false);
          launches += 1;
          events.push("launch-replacement");
          return ownedProcessClaim(attempt);
        },
        waitForReady: async () => runtimeDescriptor({ pid: 84, instanceId: "replacement" }),
      });

      expect(result).toMatchObject({ status: "started", descriptor: { pid: 84 } });
      expect(launches).toBe(1);
      expect(events).toEqual(["terminate-persisted", "launch-replacement"]);
      expect((await readdir(paths.root)).filter((name) => name.startsWith("runtime.launch-"))).toEqual([]);
    });
  });

  it("reconciles a durable claim written by the previous launch protocol", async () => {
    await withDataPaths(async (paths) => {
      const attemptId = "22222222-2222-4222-8222-222222222222";
      const claim = ownedProcessClaim({ attemptId }, { pid: 71 });
      await writeFile(
        join(paths.root, `runtime.launch-${attemptId}.json`),
        `${JSON.stringify(claim)}\n`,
        "utf8",
      );
      let alive = true;
      const events: string[] = [];

      await startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        readDescriptor: async () => null,
        processExists: async () => false,
        healthCheck: async () => null,
        getProcessIdentity: async (pid) => pid === claim.pid && alive
          ? claim.creationIdentity
          : null,
        terminateProcess: async () => {
          events.push("terminate-legacy");
          alive = false;
        },
        spawnServer: async (attempt) => {
          expect(alive).toBe(false);
          events.push("launch-replacement");
          return ownedProcessClaim(attempt);
        },
        waitForReady: async () => runtimeDescriptor({ pid: 84 }),
      });

      expect(events).toEqual(["terminate-legacy", "launch-replacement"]);
      expect((await readdir(paths.root)).filter((name) => name.startsWith("runtime.launch-"))).toEqual([]);
    });
  });

  it("clears an unleased formal claim without treating it as process ownership", async () => {
    await withDataPaths(async (paths) => {
      const attempt = runtimeLaunchAttemptWithId(
        paths.root,
        "22222222-2222-4222-8222-222222222222",
      );
      const claim = ownedProcessClaim(attempt, { pid: 71 });
      await writeFile(attempt.claimPath, `${JSON.stringify(claim)}\n`, "utf8");
      const terminateProcess = vi.fn(async () => undefined);

      await startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        readDescriptor: async () => null,
        processExists: async () => false,
        healthCheck: async () => null,
        getProcessIdentity: async () => claim.creationIdentity,
        terminateProcess,
        spawnServer: async (replacement) => ownedProcessClaim(replacement),
        waitForReady: async () => runtimeDescriptor({ pid: 84 }),
      });

      expect(terminateProcess).not.toHaveBeenCalled();
      expect((await readdir(paths.root)).filter((name) => name.startsWith("runtime.launch-"))).toEqual([]);
    });
  });

  it("reuses a healthy descriptor and clears its persisted acquired claim under the lock", async () => {
    await withDataPaths(async (paths) => {
      const persistedId = "22222222-2222-4222-8222-222222222222";
      const descriptor = runtimeDescriptor({ pid: 71 });
      const { claim } = await seedAcquiredLaunchClaim(paths.root, persistedId, { pid: descriptor.pid });
      const spawnServer = vi.fn(async (attempt: RuntimeLaunchAttempt) => ownedProcessClaim(attempt));
      const events: string[] = [];

      const result = await startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        readDescriptor: async () => descriptor,
        processExists: async () => true,
        healthCheck: async () => ({ instanceId: descriptor.instanceId }),
        getProcessIdentity: async () => claim.creationIdentity,
        acquireLock: async () => ({
          release: async () => {
            expect((await readdir(paths.root)).filter((name) => name.startsWith("runtime.launch-"))).toEqual([]);
            events.push("release");
          },
        }),
        spawnServer,
      });

      expect(result).toEqual({ status: "reused", descriptor });
      expect(spawnServer).not.toHaveBeenCalled();
      expect(events).toEqual(["release"]);
    });
  });

  it("clears dead and pid-reused persisted claims without terminating foreign processes", async () => {
    await withDataPaths(async (paths) => {
      const first = await seedAcquiredLaunchClaim(
        paths.root,
        "22222222-2222-4222-8222-222222222222",
        { pid: 71 },
      );
      const second = runtimeLaunchAttemptWithId(paths.root, "33333333-3333-4333-8333-333333333333");
      await writeFile(second.pendingPath, "pending\n", "utf8");
      await writeFile(second.claimPath, `${JSON.stringify(ownedProcessClaim(second, { pid: 72 }))}\n`, "utf8");
      const terminateProcess = vi.fn(async () => undefined);

      await startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        readDescriptor: async () => null,
        processExists: async () => false,
        healthCheck: async () => null,
        getProcessIdentity: async (pid) => pid === first.claim.pid
          ? "win32:638908704000000999"
          : null,
        terminateProcess,
        spawnServer: async (attempt) => ownedProcessClaim(attempt),
        waitForReady: async () => runtimeDescriptor({ pid: 84 }),
      });

      expect(terminateProcess).not.toHaveBeenCalled();
      expect((await readdir(paths.root)).filter((name) => name.startsWith("runtime.launch-"))).toEqual([]);
    });
  });

  it.each(["EPERM", "ENOSYS"])(
    "fails explicitly when the filesystem cannot create the launch hard link (%s)",
    async (errorCode) => {
    await withDataPaths(async (paths) => {
      const attempt = runtimeLaunchAttemptWithId(paths.root, "22222222-2222-4222-8222-222222222222");
      await writeFile(attempt.pendingPath, `${JSON.stringify({ attemptId: attempt.attemptId, status: "pending" })}\n`, "utf8");
      const filesystem = runtimeFileSystem({
        link: async () => { throw Object.assign(new Error("links unavailable"), { code: errorCode }); },
      });

      await expect(acquireRuntimeLaunchLease({
        paths,
        platform: "win32",
        attemptId: attempt.attemptId,
        filesystem,
        getProcessIdentity: async () => "win32:638908704000000000",
      })).rejects.toMatchObject({ message: "RUNTIME_LAUNCH_LEASE_UNAVAILABLE", cause: { code: errorCode } });

      await expect(readFile(attempt.pendingPath, "utf8")).resolves.toContain(attempt.attemptId);
      await expect(readFile(attempt.claimPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
      await expect(readFile(attempt.leasePath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    });
  });

  it("publishes the child claim from a validated broker attestation", async () => {
    await withDataPaths(async (paths) => {
      const attempt = runtimeLaunchAttemptWithId(paths.root, "22222222-2222-4222-8222-222222222222");
      const brokerClaim = ownedProcessClaim(attempt, { pid: process.pid });
      await writeFile(attempt.pendingPath, `${JSON.stringify({ attemptId: attempt.attemptId, status: "pending" })}\n`, "utf8");
      await writeFile(attempt.brokerClaimPath, `${JSON.stringify(brokerClaim)}\n`, "utf8");
      const getProcessIdentity = vi.fn(async () => brokerClaim.creationIdentity);

      await expect(acquireRuntimeLaunchLease({
        paths,
        platform: "win32",
        attemptId: attempt.attemptId,
        useBrokerClaim: true,
        getProcessIdentity,
      })).resolves.toEqual(brokerClaim);

      expect(getProcessIdentity).toHaveBeenCalledOnce();
      expect(getProcessIdentity).toHaveBeenCalledWith(process.pid, expect.any(AbortSignal));
      await expect(readFile(attempt.brokerClaimPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
      await expect(readFile(attempt.claimPath, "utf8")).resolves.toContain(brokerClaim.creationIdentity);
      await expect(readFile(attempt.leasePath, "utf8")).resolves.toContain(attempt.attemptId);
    });
  });

  it.each(["malformed", "foreign-pid"])("rejects and clears a %s broker attestation", async (kind) => {
    await withDataPaths(async (paths) => {
      const attempt = runtimeLaunchAttemptWithId(paths.root, "22222222-2222-4222-8222-222222222222");
      const value = kind === "malformed"
        ? { attemptId: attempt.attemptId }
        : ownedProcessClaim(attempt, { pid: process.pid + 1 });
      await writeFile(attempt.pendingPath, `${JSON.stringify({ attemptId: attempt.attemptId, status: "pending" })}\n`, "utf8");
      await writeFile(attempt.brokerClaimPath, `${JSON.stringify(value)}\n`, "utf8");

      await expect(acquireRuntimeLaunchLease({
        paths,
        platform: "win32",
        attemptId: attempt.attemptId,
        useBrokerClaim: true,
        getProcessIdentity: async () => "win32:638908704000000000",
      })).rejects.toThrow("RUNTIME_LAUNCH_BROKER_CLAIM_INVALID");

      await expect(readFile(attempt.brokerClaimPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
      await expect(readFile(attempt.claimPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
      await expect(readFile(attempt.leasePath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    });
  });

  it("rejects and clears a symbolic-link broker attestation without reading it", async () => {
    await withDataPaths(async (paths) => {
      const attempt = runtimeLaunchAttemptWithId(paths.root, "22222222-2222-4222-8222-222222222222");
      await writeFile(attempt.pendingPath, `${JSON.stringify({ attemptId: attempt.attemptId, status: "pending" })}\n`, "utf8");
      const readFileSpy = vi.fn((path: string, encoding: "utf8") => readFile(path, encoding));
      const filesystem = runtimeFileSystem({
        lstat: async (path) => path === attempt.brokerClaimPath
          ? {
            dev: 1,
            ino: 2,
            size: 1,
            mtimeMs: 1,
            isFile: () => false,
            isSymbolicLink: () => true,
          }
          : fsLstat(path),
        readFile: readFileSpy,
      });

      await expect(acquireRuntimeLaunchLease({
        paths,
        platform: "win32",
        attemptId: attempt.attemptId,
        useBrokerClaim: true,
        filesystem,
        getProcessIdentity: async () => "win32:638908704000000000",
      })).rejects.toThrow("RUNTIME_LAUNCH_BROKER_CLAIM_UNSAFE");

      expect(readFileSpy).not.toHaveBeenCalledWith(attempt.brokerClaimPath, "utf8");
      await expect(readFile(attempt.claimPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    });
  });

  it("clears a late broker attestation after the pending token was revoked", async () => {
    await withDataPaths(async (paths) => {
      const attempt = runtimeLaunchAttemptWithId(paths.root, "22222222-2222-4222-8222-222222222222");
      await writeFile(
        attempt.brokerClaimPath,
        `${JSON.stringify(ownedProcessClaim(attempt, { pid: process.pid }))}\n`,
        "utf8",
      );

      await expect(acquireRuntimeLaunchLease({
        paths,
        platform: "win32",
        attemptId: attempt.attemptId,
        useBrokerClaim: true,
      })).rejects.toThrow("RUNTIME_LAUNCH_LEASE_REVOKED");

      await expect(readFile(attempt.brokerClaimPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
      await expect(readFile(attempt.claimPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
      await expect(readFile(attempt.leasePath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    });
  });

  it("preserves startup failure first when exact pid cleanup also fails", async () => {
    const startupError = new Error("READINESS_FAILED");
    const terminationError = new Error("TERMINATION_FAILED");
    let now = 0;

    const failure = await startOrReuseServer(options({
      startupTimeoutMs: 10,
      stopTimeoutMs: 10,
      pollIntervalMs: 5,
      now: () => now,
      readDescriptor: async () => null,
      processExists: async (pid) => pid === 84,
      spawnServer: async (attempt) => ownedProcessClaim(attempt),
      getProcessIdentity: async () => "win32:638908704000000000",
      waitForReady: async () => {
        now = 10;
        throw startupError;
      },
      terminateProcess: async (claim) => {
        expect(claim.pid).toBe(84);
        throw terminationError;
      },
      sleep: async (milliseconds) => { now += milliseconds; },
    })).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AggregateError);
    const failures = (failure as AggregateError).errors;
    expect(failures[0]).toBe(startupError);
    expect(failures[1]).toBeInstanceOf(AggregateError);
    expect((failures[1] as AggregateError).errors[0]).toBe(terminationError);
    expect((failures[1] as AggregateError).errors[1]).toMatchObject({
      message: "RUNTIME_START_CLEANUP_TIMEOUT",
    });
    expect(now).toBe(20);
  });

  it("recovers a durable launch claim when the launcher rejects after creating the child", async () => {
    const startupError = new Error("LAUNCHER_ABORTED_AFTER_START_PROCESS");
    const events: string[] = [];
    let alive = true;
    let attempt: RuntimeLaunchAttempt | undefined;

    const failure = await startOrReuseServer(options({
      readDescriptor: async () => null,
      acquireLock: async () => ({ release: async () => { events.push("release"); } }),
      createLaunchAttempt: async () => {
        const created = runtimeLaunchAttempt();
        attempt = created;
        return created;
      },
      spawnServer: async () => {
        events.push("launch");
        throw startupError;
      },
      readLaunchLease: async () => true,
      readLaunchClaim: async (requestedAttempt) => {
        events.push("read-claim");
        return ownedProcessClaim(requestedAttempt);
      },
      getProcessIdentity: async () => {
        events.push("identity");
        return alive ? "win32:638908704000000000" : null;
      },
      terminateProcess: async (claim) => {
        events.push(`terminate-${claim.pid}`);
        alive = false;
      },
      removeLaunchClaim: async (requestedAttempt) => {
        expect(requestedAttempt).toBe(attempt);
        events.push("remove-claim");
      },
      sleep: async () => undefined,
    })).catch((error: unknown) => error);

    expect(failure).toBe(startupError);
    expect(alive).toBe(false);
    expect(events).toEqual([
      "launch",
      "read-claim",
      "identity",
      "terminate-84",
      "identity",
      "remove-claim",
      "release",
    ]);
  });

  it("rejects a stale launch claim without terminating its process", async () => {
    const startupError = new Error("LAUNCHER_FAILED");
    const terminateProcess = vi.fn(async () => undefined);
    const events: string[] = [];

    const failure = await startOrReuseServer(options({
      readDescriptor: async () => null,
      acquireLock: async () => ({ release: async () => { events.push("release"); } }),
      createLaunchAttempt: async () => runtimeLaunchAttempt(),
      spawnServer: async () => { throw startupError; },
      readLaunchClaim: async () => ownedProcessClaim(
        { attemptId: "22222222-2222-4222-8222-222222222222" },
      ),
      terminateProcess,
      removeLaunchClaim: async () => { events.push("remove-claim"); },
    })).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors[0]).toBe(startupError);
    expect((failure as AggregateError).errors[1]).toMatchObject({
      message: "RUNTIME_LAUNCH_CLAIM_INVALID",
    });
    expect(terminateProcess).not.toHaveBeenCalled();
    expect(events).toEqual(["remove-claim", "release"]);
  });

  it("rejects a launch attempt whose claim paths escape the data root", async () => {
    const spawnServer = vi.fn(async (attempt: RuntimeLaunchAttempt) => ownedProcessClaim(attempt));
    const removeLaunchClaim = vi.fn(async () => undefined);
    const events: string[] = [];

    const failure = await startOrReuseServer(options({
      readDescriptor: async () => null,
      acquireLock: async () => ({ release: async () => { events.push("release"); } }),
      createLaunchAttempt: async () => ({
        ...runtimeLaunchAttempt(),
        claimPath: "D:\\outside\\foreign.json",
      }),
      spawnServer,
      removeLaunchClaim,
    })).catch((error: unknown) => error);

    expect(failure).toMatchObject({ message: "RUNTIME_LAUNCH_ATTEMPT_INVALID" });
    expect(spawnServer).not.toHaveBeenCalled();
    expect(removeLaunchClaim).not.toHaveBeenCalled();
    expect(events).toEqual(["release"]);
  });

  it("rejects a symbolic-link launch claim and removes only the exact attempt paths", async () => {
    const startupError = new Error("LAUNCHER_FAILED");
    const attempt = runtimeLaunchAttempt();
    const removed: string[] = [];
    const filesystem: RuntimeFileSystem = {
      link: async () => undefined,
      lstat: async () => ({
        dev: 1,
        ino: 1,
        size: 1,
        mtimeMs: 1,
        isFile: () => false,
        isSymbolicLink: () => true,
      }),
      mkdir: async () => undefined,
      open: async () => ({ close: async () => undefined, writeFile: async () => undefined }),
      readFile: async () => { throw new Error("unsafe claim must not be read"); },
      readdir: async () => [],
      rename: async () => undefined,
      rm: async (path) => { removed.push(path); },
      stat: async () => ({ dev: 1, ino: 1, size: 1, mtimeMs: 1 }),
      writeFile: async () => undefined,
    };

    const failure = await startOrReuseServer(options({
      filesystem,
      readDescriptor: async () => null,
      createLaunchAttempt: async () => attempt,
      spawnServer: async () => { throw startupError; },
      readLaunchLease: async () => false,
      readLaunchClaim: undefined,
      removeLaunchClaim: undefined,
    })).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors[0]).toBe(startupError);
    expect((failure as AggregateError).errors[1]).toMatchObject({
      message: "RUNTIME_LAUNCH_CLAIM_UNSAFE",
    });
    expect(removed).toEqual([
      attempt.pendingPath,
      attempt.brokerClaimPath,
      attempt.leasePath,
      attempt.claimPath,
    ]);
  });

  it("does not terminate or remove state after the owned pid is reused", async () => {
    const startupError = new Error("READINESS_FAILED");
    const terminateProcess = vi.fn(async () => undefined);
    const removeDescriptorIfMatching = vi.fn(async () => true);
    const events: string[] = [];

    const failure = await startOrReuseServer(options({
      readDescriptor: async () => runtimeDescriptor({ pid: 84, instanceId: "replacement" }),
      processExists: async () => false,
      healthCheck: async () => null,
      acquireLock: async () => ({ release: async () => { events.push("release"); } }),
      createLaunchAttempt: async () => runtimeLaunchAttempt(),
      spawnServer: async (requestedAttempt) => ownedProcessClaim(requestedAttempt),
      waitForReady: async () => { throw startupError; },
      getProcessIdentity: async () => "win32:638908704000000999",
      terminateProcess,
      removeDescriptorIfMatching,
      removeLaunchClaim: async () => { events.push("remove-claim"); },
    })).catch((error: unknown) => error);

    expect(failure).toBe(startupError);
    expect(terminateProcess).not.toHaveBeenCalled();
    expect(removeDescriptorIfMatching).not.toHaveBeenCalled();
    expect(events).toEqual(["remove-claim", "release"]);
  });

  it("serializes concurrent launches and reuses the winner", async () => {
    await withDataPaths(async (paths) => {
      let spawned = 0;
      const base: RuntimeControllerOptions = {
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        startupTimeoutMs: 500,
        pollIntervalMs: 1,
        processExists: async () => true,
        healthCheck: async (descriptor) => ({ instanceId: descriptor.instanceId }),
        spawnServer: async (attempt) => {
          spawned += 1;
          await writeRuntime(paths, runtimeDescriptor({ pid: 84 }), "win32");
          return ownedProcessClaim(attempt);
        }
      };

      const [first, second] = await Promise.all([
        startOrReuseServer(base),
        startOrReuseServer(base)
      ]);

      expect(spawned).toBe(1);
      expect([first.status, second.status].sort()).toEqual(["reused", "started"]);
    });
  });

  it("recovers a lock only after proving its recorded owner is gone", async () => {
    await withDataPaths(async (paths) => {
      await writeFile(paths.runtimeLock, JSON.stringify({
        pid: 7_654_321,
        ownerId: "crashed-controller",
        startedAt: "2026-08-15T08:00:00.000Z"
      }), "utf8");
      let spawned = 0;

      const result = await startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        processExists: async (pid) => pid !== 7_654_321,
        readDescriptor: async () => null,
        spawnServer: async (attempt) => { spawned += 1; return ownedProcessClaim(attempt); },
        waitForReady: async () => runtimeDescriptor({ pid: 84 })
      });

      expect(result.status).toBe("started");
      expect(spawned).toBe(1);
      await expect(readFile(paths.runtimeLock, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    });
  });

  it("preserves a lock while its recorded owner is alive", async () => {
    await withDataPaths(async (paths) => {
      const lock = JSON.stringify({
        pid: 42,
        ownerId: "live-controller",
        startedAt: "2026-08-15T08:00:00.000Z"
      });
      await writeFile(paths.runtimeLock, lock, "utf8");
      let now = 0;

      await expect(startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        startupTimeoutMs: 10,
        pollIntervalMs: 5,
        now: () => now,
        sleep: async (milliseconds) => { now += milliseconds; },
        processExists: async () => true,
        readDescriptor: async () => null,
        spawnServer: async () => { throw new Error("must not spawn"); },
        waitForReady: async () => runtimeDescriptor()
      })).rejects.toThrow("RUNTIME_LOCK_TIMEOUT");

      await expect(readFile(paths.runtimeLock, "utf8")).resolves.toBe(lock);
    });
  });

  it("recovers an old malformed lock left before owner metadata was written", async () => {
    await withDataPaths(async (paths) => {
      await writeFile(paths.runtimeLock, "", "utf8");
      await utimes(paths.runtimeLock, new Date(0), new Date(0));

      const result = await startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        startupTimeoutMs: 100,
        pollIntervalMs: 1,
        readDescriptor: async () => null,
        spawnServer: async (attempt) => ownedProcessClaim(attempt),
        waitForReady: async () => runtimeDescriptor({ pid: 84 })
      });

      expect(result.status).toBe("started");
      await expect(readFile(paths.runtimeLock, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    });
  });

  it("preserves a fresh malformed lock that may still be receiving owner metadata", async () => {
    await withDataPaths(async (paths) => {
      await writeFile(paths.runtimeLock, "{", "utf8");

      await expect(startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        startupTimeoutMs: 20,
        pollIntervalMs: 1,
        readDescriptor: async () => null,
        spawnServer: async () => { throw new Error("must not spawn"); },
        waitForReady: async () => runtimeDescriptor()
      })).rejects.toThrow("RUNTIME_LOCK_TIMEOUT");

      await expect(readFile(paths.runtimeLock, "utf8")).resolves.toBe("{");
    });
  });

  it("does not remove a replacement lock during concurrent stale recovery", async () => {
    await withDataPaths(async (paths) => {
      const stalePid = 7_654_321;
      await writeFile(paths.runtimeLock, JSON.stringify({
        pid: stalePid,
        ownerId: "stale-concurrent-owner",
        startedAt: "2026-08-15T08:00:00.000Z"
      }), "utf8");

      let recoveryClaimed = false;
      let directRuntimeRemovals = 0;
      let replacementOpenedResolve: (() => void) | undefined;
      const replacementOpened = new Promise<void>((resolve) => { replacementOpenedResolve = resolve; });
      const filesystem: RuntimeFileSystem = {
        lstat: (path) => fsStat(path),
        mkdir: (path, options) => fsMkdir(path, options),
        open: async (path, flags, mode) => {
          const handle = await fsOpen(path, flags, mode);
          if (path === paths.runtimeLock && directRuntimeRemovals >= 2) replacementOpenedResolve?.();
          return handle;
        },
        readFile: (path, encoding) => readFile(path, encoding),
        readdir: (path) => readdir(path),
        rename: (oldPath, newPath) => fsRename(oldPath, newPath),
        rm: async (path, options) => {
          if (path === paths.runtimeLock && !recoveryClaimed) {
            directRuntimeRemovals += 1;
            if (directRuntimeRemovals === 1) await replacementOpened;
          }
          await rm(path, options);
        },
        writeFile: (path, data, options) => writeFile(path, data, options),
        link: async (existingPath, newPath) => {
          if (existingPath === paths.runtimeLock && newPath.includes(".recovery-")) recoveryClaimed = true;
          await fsLink(existingPath, newPath);
        },
        stat: (path) => fsStat(path)
      };
      let staleProbes = 0;
      let releaseProbes: (() => void) | undefined;
      const bothProbed = new Promise<void>((resolve) => { releaseProbes = resolve; });
      let spawned = 0;
      const controller: RuntimeControllerOptions = {
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        startupTimeoutMs: 500,
        pollIntervalMs: 1,
        filesystem,
        processExists: async (pid) => {
          if (pid !== stalePid) return true;
          staleProbes += 1;
          if (staleProbes === 2) releaseProbes?.();
          await bothProbed;
          return false;
        },
        healthCheck: async (descriptor) => ({ instanceId: descriptor.instanceId }),
        spawnServer: async (attempt) => {
          spawned += 1;
          await writeRuntime(paths, runtimeDescriptor({ pid: process.pid }), "win32", filesystem);
          return ownedProcessClaim(attempt, { pid: process.pid });
        }
      };

      const results = await Promise.all([
        startOrReuseServer(controller),
        startOrReuseServer(controller)
      ]);

      expect(spawned).toBe(1);
      expect(results.map((result) => result.status).sort()).toEqual(["reused", "started"]);
    });
  });

  it("recovers after a controller crashes with the stale-lock claim published", async () => {
    await withDataPaths(async (paths) => {
      const stalePid = 7_654_321;
      await writeFile(paths.runtimeLock, JSON.stringify({
        pid: stalePid,
        ownerId: "stale-crash-owner",
        startedAt: "2026-08-15T08:00:00.000Z"
      }), "utf8");

      let claimPublished = false;
      const crashingFilesystem: RuntimeFileSystem = {
        lstat: (path) => fsStat(path),
        mkdir: (path, options) => fsMkdir(path, options),
        open: (path, flags, mode) => fsOpen(path, flags, mode),
        readFile: (path, encoding) => readFile(path, encoding),
        readdir: (path) => readdir(path),
        rename: (oldPath, newPath) => fsRename(oldPath, newPath),
        rm: async (path, options) => {
          if (claimPublished && path.includes(".recovery-")) return;
          await rm(path, options);
        },
        writeFile: (path, data, options) => writeFile(path, data, options),
        link: async (existingPath, newPath) => {
          await fsLink(existingPath, newPath);
          if (existingPath === paths.runtimeLock
            && newPath.includes(".recovery-")
            && !newPath.includes(".owner")) {
            claimPublished = true;
            throw new Error("SIMULATED_RECOVERY_CRASH");
          }
        },
        stat: (path) => fsStat(path)
      };

      await expect(startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        startupTimeoutMs: 100,
        pollIntervalMs: 1,
        filesystem: crashingFilesystem,
        processExists: async () => false,
        readDescriptor: async () => null,
        spawnServer: async () => { throw new Error("must not spawn"); },
        waitForReady: async () => runtimeDescriptor()
      })).rejects.toThrow("SIMULATED_RECOVERY_CRASH");

      expect((await readdir(paths.root)).some((name) => name.startsWith("runtime.lock.recovery-"))).toBe(true);

      const result = await startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        startupTimeoutMs: 200,
        pollIntervalMs: 1,
        processExists: async () => false,
        readDescriptor: async () => null,
        spawnServer: async (attempt) => ownedProcessClaim(attempt),
        waitForReady: async () => runtimeDescriptor({ pid: 84 })
      });

      expect(result.status).toBe("started");
      expect((await readdir(paths.root)).filter((name) => name.startsWith("runtime.lock.recovery-"))).toEqual([]);
    });
  });

  it("cleans orphaned recovery artifacts after a crash immediately following fixed-lock unlink", async () => {
    await withDataPaths(async (paths) => {
      const stalePid = 7_654_321;
      await writeFile(paths.runtimeLock, JSON.stringify({
        pid: stalePid,
        ownerId: "stale-post-unlink-owner",
        startedAt: "2026-08-15T08:00:00.000Z"
      }), "utf8");

      let claimPublished = false;
      let fixedLockUnlinked = false;
      const crashingFilesystem: RuntimeFileSystem = {
        lstat: (path) => fsStat(path),
        mkdir: (path, options) => fsMkdir(path, options),
        open: (path, flags, mode) => fsOpen(path, flags, mode),
        readFile: (path, encoding) => readFile(path, encoding),
        readdir: (path) => readdir(path),
        rename: (oldPath, newPath) => fsRename(oldPath, newPath),
        rm: async (path, options) => {
          if (path === paths.runtimeLock && claimPublished) {
            await rm(path, options);
            fixedLockUnlinked = true;
            throw new Error("SIMULATED_POST_UNLINK_CRASH");
          }
          if (fixedLockUnlinked && path.includes(".recovery-")) return;
          await rm(path, options);
        },
        writeFile: (path, data, options) => writeFile(path, data, options),
        link: async (existingPath, newPath) => {
          await fsLink(existingPath, newPath);
          if (existingPath === paths.runtimeLock
            && newPath.includes(".recovery-")
            && !newPath.includes(".owner")) {
            claimPublished = true;
          }
        },
        stat: (path) => fsStat(path)
      };

      await expect(startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        startupTimeoutMs: 100,
        pollIntervalMs: 1,
        filesystem: crashingFilesystem,
        processExists: async () => false,
        readDescriptor: async () => null,
        spawnServer: async () => { throw new Error("must not spawn"); },
        waitForReady: async () => runtimeDescriptor()
      })).rejects.toThrow("SIMULATED_POST_UNLINK_CRASH");

      await expect(readFile(paths.runtimeLock, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
      expect((await readdir(paths.root)).filter((name) => name.startsWith("runtime.lock.recovery-")))
        .toHaveLength(2);

      const result = await startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        startupTimeoutMs: 200,
        pollIntervalMs: 1,
        processExists: async () => false,
        readDescriptor: async () => null,
        spawnServer: async (attempt) => ownedProcessClaim(attempt),
        waitForReady: async () => runtimeDescriptor({ pid: 84 })
      });

      expect(result.status).toBe("started");
      expect((await readdir(paths.root)).filter((name) => name.startsWith("runtime.lock.recovery-"))).toEqual([]);
    });
  });

  it("fails startup after a bounded readiness deadline", async () => {
    let now = 0;
    let spawnedAlive = true;
    const pending = options({
      readDescriptor: async () => null,
      waitForReady: undefined,
      startupTimeoutMs: 10,
      pollIntervalMs: 5,
      now: () => now,
      sleep: async (milliseconds) => { now += milliseconds; },
      processExists: async (pid) => pid === 84 && spawnedAlive,
      getProcessIdentity: async () => spawnedAlive ? "win32:638908704000000000" : null,
      terminateProcess: async (claim) => {
        expect(claim.pid).toBe(84);
        spawnedAlive = false;
      },
    });
    await expect(startOrReuseServer(pending)).rejects.toThrow("RUNTIME_START_TIMEOUT");
    expect(spawnedAlive).toBe(false);
  });

  it("gives a cold runtime twenty seconds to become ready by default", async () => {
    let readinessDeadline: number | undefined;
    const result = await startOrReuseServer(options({
      now: () => 0,
      readDescriptor: async () => null,
      waitForReady: async (deadline) => {
        readinessDeadline = deadline;
        return runtimeDescriptor({ pid: 84, instanceId: "cold-runtime" });
      },
    }));

    expect(result.status).toBe("started");
    expect(readinessDeadline).toBe(20_000);
  });

  it("aborts a hung pid probe at the shared startup deadline", async () => {
    let aborted = false;
    const descriptor = runtimeDescriptor();
    await expect(startOrReuseServer(options({
      readDescriptor: async () => descriptor,
      startupTimeoutMs: 20,
      processExists: async (_pid, signal) => new Promise<boolean>((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          aborted = true;
          reject(signal.reason);
        }, { once: true });
      }),
      spawnServer: async () => { throw new Error("must not spawn"); }
    }))).rejects.toThrow("RUNTIME_START_TIMEOUT");
    expect(aborted).toBe(true);
  });

  it("forwards the startup deadline to the default native pid command", async () => {
    let aborted = false;
    const descriptor = runtimeDescriptor({ pid: process.pid });
    await expect(startOrReuseServer(options({
      readDescriptor: async () => descriptor,
      startupTimeoutMs: 20,
      processExists: undefined,
      runCommand: async (_command, _cwd, signal) => new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          aborted = true;
          reject(signal.reason);
        }, { once: true });
      }),
      spawnServer: async () => { throw new Error("must not spawn"); }
    }))).rejects.toThrow("RUNTIME_START_TIMEOUT");
    expect(aborted).toBe(true);
  });

  it("falls back to the native pid probe when tasklist is unavailable", async () => {
    const descriptor = runtimeDescriptor({ pid: process.pid });
    const result = await startOrReuseServer(options({
      readDescriptor: async () => descriptor,
      processExists: undefined,
      runCommand: async () => ({ exitCode: 1, stdout: "", stderr: "ERROR: Access denied" }),
      healthCheck: async () => ({ instanceId: descriptor.instanceId }),
      spawnServer: async () => { throw new Error("must not spawn"); },
    }));

    expect(result).toEqual({ status: "reused", descriptor });
  });

  it("falls back to the native pid probe when tasklist launch rejects", async () => {
    const descriptor = runtimeDescriptor({ pid: process.pid });
    const result = await startOrReuseServer(options({
      readDescriptor: async () => descriptor,
      processExists: undefined,
      runCommand: async () => {
        throw Object.assign(new Error("tasklist blocked"), { code: "EACCES" });
      },
      healthCheck: async () => ({ instanceId: descriptor.instanceId }),
      spawnServer: async () => { throw new Error("must not spawn"); },
    }));

    expect(result).toEqual({ status: "reused", descriptor });
  });

  it("maps signal probe results after a tasklist launch rejection", async () => {
    const descriptor = runtimeDescriptor({ pid: 99_993 });
    const runCommand = async () => {
      throw Object.assign(new Error("tasklist missing"), { code: "ENOENT" });
    };
    const kill = vi.spyOn(process, "kill").mockImplementation(() => {
      throw Object.assign(new Error("operation not permitted"), { code: "EPERM" });
    });
    try {
      await expect(verifyRuntime(descriptor, options({
        processExists: undefined,
        runCommand,
        healthCheck: async () => ({ instanceId: descriptor.instanceId }),
      }))).resolves.toBe(true);

      kill.mockImplementation(() => {
        throw Object.assign(new Error("process missing"), { code: "ESRCH" });
      });
      await expect(verifyRuntime(descriptor, options({
        processExists: undefined,
        runCommand,
      }))).resolves.toBe(false);

      kill.mockImplementation(() => {
        throw Object.assign(new Error("probe failed"), { code: "EIO" });
      });
      await expect(verifyRuntime(descriptor, options({
        processExists: undefined,
        runCommand,
      }))).rejects.toMatchObject({ code: "EIO" });
    } finally {
      kill.mockRestore();
    }
  });

  it("propagates an abort rejection without falling back to signal zero", async () => {
    const descriptor = runtimeDescriptor({ pid: process.pid });
    const abort = Object.assign(new Error("operation aborted"), { name: "AbortError", code: "ABORT_ERR" });
    const kill = vi.spyOn(process, "kill");
    try {
      await expect(verifyRuntime(descriptor, options({
        processExists: undefined,
        runCommand: async () => { throw abort; },
      }))).rejects.toBe(abort);
      expect(kill).not.toHaveBeenCalled();
    } finally {
      kill.mockRestore();
    }
  });

  it("treats a permission-denied signal probe as an existing process", async () => {
    const descriptor = runtimeDescriptor({ pid: 99_991 });
    const kill = vi.spyOn(process, "kill").mockImplementation(() => {
      throw Object.assign(new Error("operation not permitted"), { code: "EPERM" });
    });
    try {
      await expect(verifyRuntime(descriptor, options({
        processExists: undefined,
        runCommand: async () => ({ exitCode: 1, stdout: "", stderr: "ERROR: Access denied" }),
        healthCheck: async () => ({ instanceId: descriptor.instanceId }),
      }))).resolves.toBe(true);
    } finally {
      kill.mockRestore();
    }
  });

  it("treats a missing-process signal result as absent and propagates unexpected failures", async () => {
    const descriptor = runtimeDescriptor({ pid: 99_992 });
    const kill = vi.spyOn(process, "kill").mockImplementation(() => {
      throw Object.assign(new Error("process missing"), { code: "ESRCH" });
    });
    try {
      await expect(verifyRuntime(descriptor, options({
        processExists: undefined,
        runCommand: async () => ({ exitCode: 1, stdout: "", stderr: "ERROR: Access denied" }),
      }))).resolves.toBe(false);
    } finally {
      kill.mockRestore();
    }

    const unexpected = vi.spyOn(process, "kill").mockImplementation(() => {
      throw Object.assign(new Error("probe failed"), { code: "EIO" });
    });
    try {
      await expect(verifyRuntime(descriptor, options({
        processExists: undefined,
        runCommand: async () => ({ exitCode: 1, stdout: "", stderr: "ERROR: Access denied" }),
      }))).rejects.toMatchObject({ code: "EIO" });
    } finally {
      unexpected.mockRestore();
    }
  });

  it("launches the Windows server through a bounded broker without inheriting capture handles", async () => {
    await withDataPaths(async (paths) => {
      let publication: Promise<OwnedProcessClaim> | undefined;
      const unref = vi.fn();
      const spawn = vi.fn((
        _command: string,
        _args: readonly string[],
        _options: object,
      ): RuntimeSpawnedProcess => {
        publication = publishWindowsLaunchClaim(paths);
        const child: RuntimeSpawnedProcess = {
          pid: 64,
          kill: () => true,
          unref,
          once: (event, listener) => {
            if (event === "close") queueMicrotask(() => listener(0, null));
            return child;
          },
        };
        return child;
      });
      const runCommand = vi.fn(async () => { throw new Error("launcher shell must not be used"); });
      await startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        execPath: "C:\\Program Files\\nodejs\\node.exe",
        readDescriptor: async () => null,
        processExists: async () => true,
        healthCheck: async (descriptor) => ({ instanceId: descriptor.instanceId }),
        spawn,
        runCommand,
        waitForReady: async () => runtimeDescriptor({ pid: 84 })
      });

      await publication;
      expect(spawn).toHaveBeenCalledOnce();
      expect(spawn.mock.calls[0]?.[0]).toBe("powershell.exe");
      expect(spawn.mock.calls[0]?.[1]).toEqual([
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        expect.any(String),
      ]);
      expect(spawn.mock.calls[0]?.[2]).toMatchObject({
        detached: false,
        env: {
          PLUGIN_DATA: paths.root,
          TASKBOARD_LAUNCH_ATTEMPT_ID: expect.stringMatching(/^[0-9a-f-]{36}$/i),
        },
        shell: false,
        stdio: "ignore",
        windowsHide: true,
      });
      const encoded = spawn.mock.calls[0]?.[1]?.[4];
      expect(encoded).toBeDefined();
      const brokerScript = Buffer.from(encoded!, "base64").toString("utf16le");
      expect(brokerScript).toContain("Start-Process -FilePath 'C:\\Program Files\\nodejs\\node.exe'");
      expect(brokerScript).toContain(join(paths.root, "server.js").replace(/'/g, "''"));
      expect(unref).toHaveBeenCalledOnce();
      expect(runCommand).not.toHaveBeenCalled();
      expect((await readdir(paths.root)).filter((name) => name.startsWith("runtime.launch-"))).toEqual([]);
    });
  });

  it("terminates only the spawned Windows process tree when readiness reports a foreign pid", async () => {
    await withDataPaths(async (paths) => {
      const commands: DirectCommand[] = [];
      let spawnedAlive = true;
      const runCommand = vi.fn(async (command: DirectCommand) => {
        commands.push(command);
        if (command.command === "powershell.exe") {
          return spawnedAlive
            ? { exitCode: 0, stdout: "win32:638908704000000000", stderr: "" }
            : { exitCode: 3, stdout: "", stderr: "" };
        }
        if (command.command === "taskkill.exe") {
          spawnedAlive = false;
          return { exitCode: 0, stdout: "SUCCESS", stderr: "" };
        }
        throw new Error(`Unexpected command: ${command.command}`);
      });
      const foreignDescriptor = runtimeDescriptor({ pid: 85, instanceId: "foreign-instance" });
      let publication: Promise<OwnedProcessClaim> | undefined;
      const spawn = vi.fn((): RuntimeSpawnedProcess => {
        publication = publishWindowsLaunchClaim(paths);
        const child: RuntimeSpawnedProcess = {
          pid: 64,
          kill: () => true,
          unref: () => undefined,
          once: (event, listener) => {
            if (event === "close") queueMicrotask(() => listener(0, null));
            return child;
          },
        };
        return child;
      });

      const failure = await startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        readDescriptor: async () => null,
        processExists: async (pid) => pid === 84 && spawnedAlive,
        spawn,
        runCommand,
        waitForReady: async () => foreignDescriptor,
      }).catch((error: unknown) => error);

      await publication;
      expect(failure).toMatchObject({
        message: "RUNTIME_PID_MISMATCH",
        spawnedPid: 84,
        descriptorPid: 85,
      });
      expect(commands.filter((command) => command.command === "taskkill.exe")).toEqual([{
        command: "taskkill.exe",
        args: ["/PID", "84", "/T", "/F"],
        shell: false,
      }]);
      expect(commands.flatMap((command) => [...command.args])).not.toContain("85");
    });
  });

  it("revokes and waits for a retained direct child when lease publication times out", async () => {
    await withDataPaths(async (paths) => {
      let spawnedAlive = true;
      let closeListener: ((...args: unknown[]) => void) | undefined;
      const kill = vi.fn(() => {
        spawnedAlive = false;
        queueMicrotask(() => closeListener?.(null, "SIGKILL"));
        return true;
      });
      const child: RuntimeSpawnedProcess = {
        pid: 84,
        kill,
        unref: vi.fn(),
        once: (event, listener) => {
          if (event === "close") closeListener = listener;
          return child;
        },
      };
      const spawn = vi.fn(() => child);

      await expect(startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        startupTimeoutMs: 20,
        stopTimeoutMs: 100,
        pollIntervalMs: 1,
        readDescriptor: async () => null,
        processExists: async () => false,
        spawn,
      })).rejects.toThrow("RUNTIME_START_TIMEOUT");

      expect(spawnedAlive).toBe(false);
      expect(kill).toHaveBeenCalledOnce();
      expect(kill).toHaveBeenCalledWith("SIGKILL");
      expect((await readdir(paths.root)).filter((name) => name.startsWith("runtime.launch-"))).toEqual([]);
      await expect(readFile(paths.runtimeLock, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    });
  });

  it("reconciles a leased service after pending revocation succeeds but the first broker await times out", async () => {
    await withDataPaths(async (paths) => {
      const events: string[] = [];
      let serviceAlive = true;
      let clock = 0;
      const cleanupBudgetMs = 1_000;
      let closeListener: ((...args: unknown[]) => void) | undefined;
      const publication = observedDeferred<OwnedProcessClaim>();
      const kill = vi.fn(() => {
        const call = kill.mock.calls.length;
        events.push(`broker-kill-${call}`);
        if (call === 1) clock += cleanupBudgetMs;
        else queueMicrotask(() => closeListener?.(0, null));
        return true;
      });
      const child: RuntimeSpawnedProcess = {
        pid: 64,
        kill,
        unref: vi.fn(),
        once: (event, listener) => {
          if (event === "close") closeListener = listener;
          return child;
        },
      };

      const failure = await startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        startupTimeoutMs: 1_000,
        stopTimeoutMs: cleanupBudgetMs,
        pollIntervalMs: 1,
        now: () => clock,
        sleep: async () => {
          const outcome = await publication.outcome;
          if (!outcome.ok) throw outcome.error;
          events.push("lease-published");
          clock = 1_000;
        },
        readDescriptor: async () => null,
        processExists: async () => false,
        acquireLock: async () => ({
          release: async () => {
            expect(serviceAlive).toBe(false);
            expect((await readdir(paths.root)).filter((name) => name.startsWith("runtime.launch-"))).toEqual([]);
            events.push("release");
          },
        }),
        spawn: () => {
          void publishWindowsLaunchClaim(paths).then(publication.resolve, publication.reject);
          return child;
        },
        getProcessIdentity: async () => serviceAlive
          ? "win32:638908704000000000"
          : null,
        terminateProcess: async () => {
          events.push("terminate-service");
          serviceAlive = false;
        },
      }).catch((error: unknown) => error);

      expect(await publication.outcome).toMatchObject({ ok: true });
      expect(failure).toBeInstanceOf(AggregateError);
      expect((failure as AggregateError).errors[0]).toMatchObject({ message: "RUNTIME_START_TIMEOUT" });
      expect((failure as AggregateError).errors[1]).toMatchObject({ message: "RUNTIME_START_CLEANUP_TIMEOUT" });
      expect(kill).toHaveBeenCalledTimes(2);
      expect(events.indexOf("terminate-service")).toBeGreaterThan(events.indexOf("broker-kill-1"));
      expect(events.indexOf("broker-kill-2")).toBeGreaterThan(events.indexOf("terminate-service"));
      expect(events.at(-1)).toBe("release");
    });
  });

  it("retries reconciliation after pending revocation and broker cleanup both fail", async () => {
    await withDataPaths(async (paths) => {
      const startupError = new Error("RUNTIME_START_TIMEOUT");
      const revokeError = new Error("PENDING_REVOKE_FAILED");
      const brokerError = new Error("BROKER_KILL_FAILED");
      const events: string[] = [];
      let serviceAlive = true;
      let clock = 0;
      let revokeCalls = 0;
      let closeListener: ((...args: unknown[]) => void) | undefined;
      const publication = observedDeferred<OwnedProcessClaim>();
      const kill = vi.fn(() => {
        const call = kill.mock.calls.length;
        events.push(`broker-kill-${call}`);
        if (call === 1) throw brokerError;
        queueMicrotask(() => closeListener?.(0, null));
        return true;
      });
      const child: RuntimeSpawnedProcess = {
        pid: 64,
        kill,
        unref: vi.fn(),
        once: (event, listener) => {
          if (event === "close") closeListener = listener;
          return child;
        },
      };

      const failure = await startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        startupTimeoutMs: 1_000,
        stopTimeoutMs: 1_000,
        pollIntervalMs: 1,
        now: () => clock,
        sleep: async () => {
          const outcome = await publication.outcome;
          if (!outcome.ok) throw outcome.error;
          events.push("lease-published");
          clock = 1_000;
        },
        readDescriptor: async () => null,
        processExists: async () => false,
        acquireLock: async () => ({
          release: async () => {
            expect(serviceAlive).toBe(false);
            expect((await readdir(paths.root)).filter((name) => name.startsWith("runtime.launch-"))).toEqual([]);
            events.push("release");
          },
        }),
        revokeLaunchAttempt: async (attempt) => {
          revokeCalls += 1;
          events.push(`revoke-${revokeCalls}`);
          if (revokeCalls === 1) throw revokeError;
          await rm(attempt.pendingPath, { force: true });
        },
        spawn: () => {
          void publishWindowsLaunchClaim(paths).then(publication.resolve, publication.reject);
          return child;
        },
        getProcessIdentity: async () => serviceAlive
          ? "win32:638908704000000000"
          : null,
        terminateProcess: async () => {
          events.push("terminate-service");
          serviceAlive = false;
        },
      }).catch((error: unknown) => error);

      expect(await publication.outcome).toMatchObject({ ok: true });
      expect(failure).toBeInstanceOf(AggregateError);
      expect((failure as AggregateError).errors[0]).toMatchObject(startupError);
      expect((failure as AggregateError).errors[1]).toBe(revokeError);
      expect((failure as AggregateError).errors[2]).toBe(brokerError);
      expect(revokeCalls).toBe(2);
      expect(kill).toHaveBeenCalledTimes(2);
      expect(events.indexOf("terminate-service")).toBeGreaterThan(events.indexOf("revoke-2"));
      expect(events.at(-1)).toBe("release");
    });
  });

  it("does not taskkill a reused Windows pid whose creation identity changed", async () => {
    await withDataPaths(async (paths) => {
      const taskkill = vi.fn(async () => ({ exitCode: 0, stdout: "SUCCESS", stderr: "" }));
      const runCommand = vi.fn(async (command: DirectCommand) => {
        if (command.command === "taskkill.exe") return taskkill();
        return { exitCode: 0, stdout: "win32:638908704000000999", stderr: "" };
      });
      const startupError = new Error("READINESS_FAILED");

      const failure = await startOrReuseServer({
        paths,
        serverEntry: join(paths.root, "server.js"),
        platform: "win32",
        readDescriptor: async () => null,
        processExists: async () => false,
        runCommand,
        spawnServer: async (attempt) => ownedProcessClaim(attempt),
        waitForReady: async () => { throw startupError; },
      }).catch((error: unknown) => error);

      expect(failure).toBe(startupError);
      expect(taskkill).not.toHaveBeenCalled();
      expect((await readdir(paths.root)).filter((name) => name.startsWith("runtime.launch-"))).toEqual([]);
    });
  });

  it("rechecks a matching macOS creation identity before sending SIGKILL", async () => {
    const paths = getDataPaths("darwin", { PLUGIN_DATA: "/tmp/taskboard-data" });
    const attemptId = "11111111-1111-4111-8111-111111111111";
    const attempt: RuntimeLaunchAttempt = {
      attemptId,
      pendingPath: `/tmp/taskboard-data/runtime.launch-${attemptId}.pending`,
      brokerClaimPath: `/tmp/taskboard-data/runtime.launch-${attemptId}.broker.json`,
      claimPath: `/tmp/taskboard-data/runtime.launch-${attemptId}.claim.json`,
      leasePath: `/tmp/taskboard-data/runtime.launch-${attemptId}.lease`,
    };
    const creationIdentity = "darwin:Sat Aug 15 08:00:00 2026 /usr/local/bin/node";
    let alive = true;
    const runCommand = vi.fn(async (command: DirectCommand) => {
      expect(command).toEqual({
        command: "ps",
        args: ["-p", "84", "-o", "lstart=", "-o", "comm="],
        shell: false,
      });
      return alive
        ? { exitCode: 0, stdout: " Sat  Aug 15 08:00:00 2026  /usr/local/bin/node \n", stderr: "" }
        : { exitCode: 1, stdout: "", stderr: "" };
    });
    const kill = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
      expect(pid).toBe(84);
      expect(signal).toBe("SIGKILL");
      alive = false;
      return true;
    });
    const startupError = new Error("READINESS_FAILED");
    try {
      const failure = await startOrReuseServer({
        paths,
        serverEntry: "/tmp/taskboard/server.js",
        platform: "darwin",
        readDescriptor: async () => null,
        processExists: async () => false,
        acquireLock: async () => ({ release: async () => undefined }),
        removeStaleDescriptor: async () => undefined,
        createLaunchAttempt: async () => attempt,
        removeLaunchClaim: async () => undefined,
        runCommand,
        spawnServer: async () => ownedProcessClaim(attempt, { creationIdentity }),
        waitForReady: async () => { throw startupError; },
      }).catch((error: unknown) => error);

      expect(failure).toBe(startupError);
      expect(kill).toHaveBeenCalledOnce();
      expect(runCommand).toHaveBeenCalledTimes(3);
    } finally {
      kill.mockRestore();
    }
  });
});

describe("instance-safe stop", () => {
  it("posts matching credentials, waits for that instance to stop, and removes it", async () => {
    const descriptor = runtimeDescriptor();
    const requestStop = vi.fn(async () => undefined);
    const removeDescriptorIfMatching = vi.fn(async () => true);
    let healthChecks = 0;
    await stopRuntime(options({
      readDescriptor: async () => descriptor,
      healthCheck: async () => {
        healthChecks += 1;
        return healthChecks < 3 ? { instanceId: descriptor.instanceId } : null;
      },
      requestStop,
      removeDescriptorIfMatching,
      sleep: async () => undefined
    }));

    expect(requestStop).toHaveBeenCalledWith(descriptor, expect.any(AbortSignal));
    expect(removeDescriptorIfMatching).toHaveBeenCalledWith(descriptor.instanceId);
  });

  it("does not send a stop request to a reused unrelated pid", async () => {
    const descriptor = runtimeDescriptor();
    const requestStop = vi.fn(async () => undefined);
    const removeDescriptorIfMatching = vi.fn(async () => true);
    await stopRuntime(options({
      readDescriptor: async () => descriptor,
      healthCheck: async () => ({ instanceId: "unrelated-instance" }),
      requestStop,
      removeDescriptorIfMatching
    }));

    expect(requestStop).not.toHaveBeenCalled();
    expect(removeDescriptorIfMatching).toHaveBeenCalledWith(descriptor.instanceId);
  });

  it("sends the control credential and instance ID to the loopback stop endpoint", async () => {
    const descriptor = runtimeDescriptor();
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    let healthChecks = 0;
    await stopRuntime(options({
      readDescriptor: async () => descriptor,
      healthCheck: async () => ++healthChecks === 1 ? { instanceId: descriptor.instanceId } : null,
      fetch,
      removeDescriptorIfMatching: async () => true,
      sleep: async () => undefined
    }));

    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:40123/api/v1/control/stop",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          authorization: "Bearer control-secret",
          "x-taskboard-instance": "instance-a"
        })
      })
    );
  });
});
