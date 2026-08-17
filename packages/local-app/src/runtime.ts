import { spawn as nodeSpawn, type SpawnOptions } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  link as nodeLink,
  lstat as nodeLstat,
  mkdir as nodeMkdir,
  open as nodeOpen,
  readFile as nodeReadFile,
  readdir as nodeReaddir,
  rename as nodeRename,
  rm as nodeRm,
  stat as nodeStat,
  writeFile as nodeWriteFile
} from "node:fs/promises";
import { basename, dirname, posix, win32 } from "node:path";

import { runDirect, type DataPaths, type DirectCommand, type SupportedPlatform } from "../../platform/src/index.js";

export interface RuntimeDescriptor {
  pid: number;
  port: number;
  instanceId: string;
  controlCredential: string;
  startedAt: string;
}

export interface RuntimeHealth {
  instanceId: string;
}

export interface RuntimeLaunchAttempt {
  attemptId: string;
  pendingPath: string;
  brokerClaimPath: string;
  claimPath: string;
  leasePath: string;
  legacyClaimPath?: string;
  legacyCandidatePath?: string;
}

export interface OwnedProcessClaim {
  attemptId: string;
  pid: number;
  creationIdentity: string;
  createdAt: string;
}

export interface RuntimeLock {
  release(): Promise<void>;
}

export interface RuntimeFileHandle {
  close(): Promise<void>;
  writeFile(data: string): Promise<void>;
}

export interface RuntimeFileSystem {
  link(existingPath: string, newPath: string): Promise<void>;
  lstat(path: string): Promise<RuntimeFileStat>;
  mkdir(path: string, options: { recursive: true }): Promise<unknown>;
  open(path: string, flags: "wx", mode?: number): Promise<RuntimeFileHandle>;
  readFile(path: string, encoding: "utf8"): Promise<string>;
  readdir(path: string): Promise<string[]>;
  rename(oldPath: string, newPath: string): Promise<void>;
  rm(path: string, options: { force: true }): Promise<void>;
  stat(path: string): Promise<RuntimeFileStat>;
  writeFile(path: string, data: string, options: {
    encoding: "utf8";
    flag: "wx";
    mode?: number;
  }): Promise<void>;
}

export interface RuntimeFileStat {
  dev: number;
  ino: number;
  size: number;
  mtimeMs: number;
  isFile?(): boolean;
  isSymbolicLink?(): boolean;
}

export interface RuntimeResult {
  status: "started" | "reused";
  descriptor: RuntimeDescriptor;
}

export type RuntimePaths = Pick<DataPaths, "root" | "runtime" | "runtimeLock">;
export type RuntimeFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
export interface RuntimeSpawnedProcess {
  pid?: number;
  kill(signal?: NodeJS.Signals | number): boolean;
  unref(): void;
  once?(event: "error" | "close", listener: (...args: unknown[]) => void): unknown;
}

export type RuntimeSpawn = (
  command: string,
  args: readonly string[],
  options: SpawnOptions
) => RuntimeSpawnedProcess;

export interface AcquireRuntimeLaunchLeaseOptions {
  paths: RuntimePaths;
  attemptId: string;
  platform?: NodeJS.Platform;
  filesystem?: RuntimeFileSystem;
  getProcessIdentity?: (pid: number, signal?: AbortSignal) => Promise<string | null>;
  runCommand?: typeof runDirect;
  useBrokerClaim?: boolean;
  brokerClaimTimeoutMs?: number;
  deadline?: number;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
}

export interface RuntimeControllerOptions {
  paths: RuntimePaths;
  serverEntry?: string;
  platform?: NodeJS.Platform;
  execPath?: string;
  startupTimeoutMs?: number;
  stopTimeoutMs?: number;
  pollIntervalMs?: number;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
  fetch?: RuntimeFetch;
  spawn?: RuntimeSpawn;
  runCommand?: typeof runDirect;
  filesystem?: RuntimeFileSystem;
  readDescriptor?: () => Promise<RuntimeDescriptor | null>;
  processExists?: (pid: number, signal?: AbortSignal) => Promise<boolean>;
  healthCheck?: (descriptor: RuntimeDescriptor, signal?: AbortSignal) => Promise<RuntimeHealth | null>;
  acquireLock?: (deadline?: number) => Promise<RuntimeLock>;
  removeStaleDescriptor?: () => Promise<void>;
  createLaunchAttempt?: () => Promise<RuntimeLaunchAttempt>;
  listLaunchAttempts?: () => Promise<RuntimeLaunchAttempt[]>;
  revokeLaunchAttempt?: (attempt: RuntimeLaunchAttempt) => Promise<void>;
  readLaunchClaim?: (attempt: RuntimeLaunchAttempt) => Promise<OwnedProcessClaim | null>;
  readLaunchLease?: (attempt: RuntimeLaunchAttempt) => Promise<boolean>;
  removeLaunchClaim?: (attempt: RuntimeLaunchAttempt) => Promise<void>;
  getProcessIdentity?: (pid: number, signal?: AbortSignal) => Promise<string | null>;
  spawnServer?: (
    attempt: RuntimeLaunchAttempt,
    deadline?: number,
    signal?: AbortSignal,
  ) => Promise<OwnedProcessClaim>;
  waitForReady?: (deadline?: number) => Promise<RuntimeDescriptor>;
  terminateProcess?: (claim: OwnedProcessClaim, signal?: AbortSignal) => Promise<void>;
  requestStop?: (descriptor: RuntimeDescriptor, signal?: AbortSignal) => Promise<void>;
  removeDescriptorIfMatching?: (instanceId: string) => Promise<boolean>;
}

interface ResolvedRuntimeOptions {
  paths: RuntimePaths;
  platform: SupportedPlatform;
  startupTimeoutMs: number;
  stopTimeoutMs: number;
  pollIntervalMs: number;
  now: () => number;
  sleep: (milliseconds: number) => Promise<void>;
  filesystem: RuntimeFileSystem;
  readDescriptor: () => Promise<RuntimeDescriptor | null>;
  processExists: (pid: number, signal?: AbortSignal) => Promise<boolean>;
  healthCheck: (descriptor: RuntimeDescriptor, signal?: AbortSignal) => Promise<RuntimeHealth | null>;
  acquireLock: (deadline: number) => Promise<RuntimeLock>;
  removeStaleDescriptor: () => Promise<void>;
  createLaunchAttempt: () => Promise<RuntimeLaunchAttempt>;
  listLaunchAttempts: () => Promise<RuntimeLaunchAttempt[]>;
  revokeLaunchAttempt: (attempt: RuntimeLaunchAttempt, deadline: number) => Promise<void>;
  cleanupRetainedLaunch: (attempt: RuntimeLaunchAttempt, deadline: number) => Promise<void>;
  readLaunchClaim: (attempt: RuntimeLaunchAttempt) => Promise<OwnedProcessClaim | null>;
  readLaunchLease: (attempt: RuntimeLaunchAttempt) => Promise<boolean>;
  removeLaunchClaim: (attempt: RuntimeLaunchAttempt) => Promise<void>;
  getProcessIdentity: (pid: number, signal?: AbortSignal) => Promise<string | null>;
  spawnServer: (
    attempt: RuntimeLaunchAttempt,
    deadline: number,
    signal?: AbortSignal,
  ) => Promise<OwnedProcessClaim>;
  waitForReady: (deadline: number) => Promise<RuntimeDescriptor>;
  terminateProcess: (claim: OwnedProcessClaim, signal?: AbortSignal) => Promise<void>;
  requestStop: (descriptor: RuntimeDescriptor, signal?: AbortSignal) => Promise<void>;
  removeDescriptorIfMatching: (instanceId: string) => Promise<boolean>;
}

class RuntimeProcessProbeError extends Error {
  constructor(readonly probeCause: unknown) {
    super("RUNTIME_PROCESS_PROBE_FAILED");
  }
}

class RuntimePidMismatchError extends Error {
  readonly spawnedPid: number;
  readonly descriptorPid: number;

  constructor(spawnedPid: number, descriptorPid: number) {
    super("RUNTIME_PID_MISMATCH");
    this.spawnedPid = spawnedPid;
    this.descriptorPid = descriptorPid;
  }
}

type RuntimeTimeoutCode =
  | "RUNTIME_START_TIMEOUT"
  | "RUNTIME_STOP_TIMEOUT"
  | "RUNTIME_LOCK_TIMEOUT"
  | "RUNTIME_START_CLEANUP_TIMEOUT"
  | "RUNTIME_LAUNCH_BROKER_CLAIM_TIMEOUT";

const DEFAULT_STARTUP_TIMEOUT_MS = 20_000;
const DEFAULT_STOP_TIMEOUT_MS = 10_000;
const DEFAULT_POLL_INTERVAL_MS = 50;
const DEFAULT_BROKER_CLAIM_TIMEOUT_MS = 10_000;
const MALFORMED_LOCK_GRACE_MS = 1_000;
const LAUNCH_ATTEMPT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LAUNCH_ARTIFACT_PATTERN = /^runtime\.launch-([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.(?:pending|broker\.json|claim\.json|lease)$/i;
const LEGACY_LAUNCH_ARTIFACT_PATTERN = /^runtime\.launch-([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.(json|candidate)$/i;

interface RuntimeLockOwner {
  pid: number;
  ownerId: string;
  startedAt: string;
}

interface RuntimeLockObservation {
  identity: RuntimeFileStat;
  owner: RuntimeLockOwner | null;
  raw: string;
}

const nodeFileSystem: RuntimeFileSystem = {
  link: (existingPath, newPath) => nodeLink(existingPath, newPath),
  lstat: (path) => nodeLstat(path),
  mkdir: (path, options) => nodeMkdir(path, options),
  open: (path, flags, mode) => nodeOpen(path, flags, mode),
  readFile: (path, encoding) => nodeReadFile(path, encoding),
  readdir: (path) => nodeReaddir(path),
  rename: (oldPath, newPath) => nodeRename(oldPath, newPath),
  rm: (path, options) => nodeRm(path, options),
  stat: (path) => nodeStat(path),
  writeFile: (path, data, options) => nodeWriteFile(path, data, options)
};

function supportedPlatform(platform: NodeJS.Platform): SupportedPlatform {
  if (platform !== "win32" && platform !== "darwin") {
    throw new Error("PLATFORM_UNSUPPORTED");
  }
  return platform;
}

function pathApi(platform: SupportedPlatform): typeof win32 | typeof posix {
  return platform === "win32" ? win32 : posix;
}

function assertRuntimePaths(paths: RuntimePaths, platform: SupportedPlatform): void {
  const path = pathApi(platform);
  const root = path.resolve(paths.root);
  for (const candidate of [paths.runtime, paths.runtimeLock]) {
    const relative = path.relative(root, path.resolve(candidate));
    if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error("RUNTIME_PATH_OUTSIDE_DATA_ROOT");
    }
  }
}

function samePath(left: string, right: string, platform: SupportedPlatform): boolean {
  const path = pathApi(platform);
  const resolvedLeft = path.resolve(left);
  const resolvedRight = path.resolve(right);
  return platform === "win32"
    ? resolvedLeft.toLowerCase() === resolvedRight.toLowerCase()
    : resolvedLeft === resolvedRight;
}

function launchAttemptPaths(
  paths: RuntimePaths,
  platform: SupportedPlatform,
  attemptId: string,
): RuntimeLaunchAttempt {
  if (!LAUNCH_ATTEMPT_ID_PATTERN.test(attemptId)) throw new Error("RUNTIME_LAUNCH_ATTEMPT_INVALID");
  const path = pathApi(platform);
  return {
    attemptId,
    pendingPath: path.resolve(paths.root, `runtime.launch-${attemptId}.pending`),
    brokerClaimPath: path.resolve(paths.root, `runtime.launch-${attemptId}.broker.json`),
    claimPath: path.resolve(paths.root, `runtime.launch-${attemptId}.claim.json`),
    leasePath: path.resolve(paths.root, `runtime.launch-${attemptId}.lease`),
  };
}

function assertLaunchAttempt(
  attempt: RuntimeLaunchAttempt,
  paths: RuntimePaths,
  platform: SupportedPlatform,
): void {
  const expected = launchAttemptPaths(paths, platform, attempt.attemptId);
  if (!samePath(attempt.pendingPath, expected.pendingPath, platform)
    || !samePath(attempt.brokerClaimPath, expected.brokerClaimPath, platform)
    || !samePath(attempt.claimPath, expected.claimPath, platform)
    || !samePath(attempt.leasePath, expected.leasePath, platform)
    || (attempt.legacyClaimPath !== undefined && !samePath(
      attempt.legacyClaimPath,
      pathApi(platform).resolve(paths.root, `runtime.launch-${attempt.attemptId}.json`),
      platform,
    ))
    || (attempt.legacyCandidatePath !== undefined && !samePath(
      attempt.legacyCandidatePath,
      pathApi(platform).resolve(paths.root, `runtime.launch-${attempt.attemptId}.candidate`),
      platform,
    ))) {
    throw new Error("RUNTIME_LAUNCH_ATTEMPT_INVALID");
  }
}

function isPendingLaunchToken(value: unknown, attempt: RuntimeLaunchAttempt): boolean {
  return !!value && typeof value === "object"
    && (value as { attemptId?: unknown }).attemptId === attempt.attemptId
    && (value as { status?: unknown }).status === "pending";
}

function isOwnedProcessClaim(value: unknown, platform: SupportedPlatform): value is OwnedProcessClaim {
  if (!value || typeof value !== "object") return false;
  const claim = value as Partial<OwnedProcessClaim>;
  return typeof claim.attemptId === "string" && LAUNCH_ATTEMPT_ID_PATTERN.test(claim.attemptId)
    && Number.isSafeInteger(claim.pid) && (claim.pid ?? 0) > 0
    && typeof claim.creationIdentity === "string"
    && claim.creationIdentity.startsWith(`${platform}:`)
    && claim.creationIdentity.length > platform.length + 1
    && typeof claim.createdAt === "string" && Number.isFinite(Date.parse(claim.createdAt));
}

function validateOwnedProcessClaim(
  value: unknown,
  attempt: RuntimeLaunchAttempt,
  platform: SupportedPlatform,
): OwnedProcessClaim {
  if (!isOwnedProcessClaim(value, platform) || value.attemptId !== attempt.attemptId) {
    throw new Error("RUNTIME_LAUNCH_CLAIM_INVALID");
  }
  return value;
}

function isRuntimeDescriptor(value: unknown): value is RuntimeDescriptor {
  if (!value || typeof value !== "object") return false;
  const descriptor = value as Partial<RuntimeDescriptor>;
  return Number.isSafeInteger(descriptor.pid) && (descriptor.pid ?? 0) > 0
    && Number.isInteger(descriptor.port) && (descriptor.port ?? 0) >= 1 && (descriptor.port ?? 0) <= 65_535
    && typeof descriptor.instanceId === "string" && descriptor.instanceId.length > 0
    && typeof descriptor.controlCredential === "string" && descriptor.controlCredential.length > 0
    && typeof descriptor.startedAt === "string" && Number.isFinite(Date.parse(descriptor.startedAt));
}

function isRuntimeLockOwner(value: unknown): value is RuntimeLockOwner {
  if (!value || typeof value !== "object") return false;
  const owner = value as Partial<RuntimeLockOwner>;
  return Number.isSafeInteger(owner.pid) && (owner.pid ?? 0) > 0
    && typeof owner.ownerId === "string" && owner.ownerId.length > 0
    && typeof owner.startedAt === "string" && Number.isFinite(Date.parse(owner.startedAt));
}

function sameLockOwner(left: RuntimeLockOwner | null, right: RuntimeLockOwner): boolean {
  return left?.pid === right.pid && left.ownerId === right.ownerId && left.startedAt === right.startedAt;
}

function isMissingFile(error: unknown): boolean {
  return !!error && typeof error === "object" && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT";
}

function isExistingFile(error: unknown): boolean {
  return !!error && typeof error === "object" && "code" in error && (error as NodeJS.ErrnoException).code === "EEXIST";
}

function isAbortError(error: unknown): boolean {
  return !!error && typeof error === "object"
    && (("name" in error && error.name === "AbortError")
      || ("code" in error && error.code === "ABORT_ERR"));
}

export async function readRuntime(
  paths: RuntimePaths,
  platform: NodeJS.Platform = process.platform,
  filesystem: RuntimeFileSystem = nodeFileSystem
): Promise<RuntimeDescriptor | null> {
  const resolvedPlatform = supportedPlatform(platform);
  assertRuntimePaths(paths, resolvedPlatform);
  try {
    const parsed: unknown = JSON.parse(await filesystem.readFile(paths.runtime, "utf8"));
    return isRuntimeDescriptor(parsed) ? parsed : null;
  } catch (error) {
    if (isMissingFile(error) || error instanceof SyntaxError) return null;
    throw error;
  }
}

export async function writeRuntime(
  paths: RuntimePaths,
  descriptor: RuntimeDescriptor,
  platform: NodeJS.Platform = process.platform,
  filesystem: RuntimeFileSystem = nodeFileSystem
): Promise<void> {
  const resolvedPlatform = supportedPlatform(platform);
  assertRuntimePaths(paths, resolvedPlatform);
  if (!isRuntimeDescriptor(descriptor)) throw new Error("RUNTIME_DESCRIPTOR_INVALID");
  await filesystem.mkdir(dirname(paths.runtime), { recursive: true });
  const temporaryPath = `${paths.runtime}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await filesystem.writeFile(temporaryPath, `${JSON.stringify(descriptor)}\n`, {
      encoding: "utf8",
      flag: "wx",
      mode: resolvedPlatform === "darwin" ? 0o600 : undefined
    });
    await filesystem.rename(temporaryPath, paths.runtime);
  } catch (error) {
    await filesystem.rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function createRuntimeLaunchAttempt(
  paths: RuntimePaths,
  platform: SupportedPlatform,
  filesystem: RuntimeFileSystem,
): Promise<RuntimeLaunchAttempt> {
  assertRuntimePaths(paths, platform);
  await filesystem.mkdir(paths.root, { recursive: true });
  const attempt = launchAttemptPaths(paths, platform, randomUUID());
  const handle = await filesystem.open(
    attempt.pendingPath,
    "wx",
    platform === "darwin" ? 0o600 : undefined,
  );
  let writeError: unknown;
  try {
    await handle.writeFile(`${JSON.stringify({ attemptId: attempt.attemptId, status: "pending" })}\n`);
  } catch (error) {
    writeError = error;
  } finally {
    try {
      await handle.close();
    } catch (error) {
      if (writeError === undefined) writeError = error;
    }
  }
  if (writeError !== undefined) {
    await filesystem.rm(attempt.pendingPath, { force: true }).catch(() => undefined);
    throw writeError;
  }
  return attempt;
}

async function listRuntimeLaunchAttempts(
  paths: RuntimePaths,
  platform: SupportedPlatform,
  filesystem: RuntimeFileSystem,
): Promise<RuntimeLaunchAttempt[]> {
  assertRuntimePaths(paths, platform);
  let names: string[];
  try {
    names = await filesystem.readdir(paths.root);
  } catch (error) {
    if (isMissingFile(error)) return [];
    throw error;
  }
  const attempts = new Map<string, RuntimeLaunchAttempt>();
  for (const name of names) {
    if (!name.startsWith("runtime.launch-")) continue;
    const match = LAUNCH_ARTIFACT_PATTERN.exec(name);
    if (match) {
      const attemptId = match[1]!;
      const existing = attempts.get(attemptId);
      if (existing?.legacyClaimPath || existing?.legacyCandidatePath) {
        throw new Error("RUNTIME_LAUNCH_ARTIFACT_INVALID");
      }
      attempts.set(attemptId, existing ?? launchAttemptPaths(paths, platform, attemptId));
      continue;
    }
    const legacyMatch = LEGACY_LAUNCH_ARTIFACT_PATTERN.exec(name);
    if (!legacyMatch) throw new Error("RUNTIME_LAUNCH_ARTIFACT_INVALID");
    const attemptId = legacyMatch[1]!;
    const existing = attempts.get(attemptId) ?? launchAttemptPaths(paths, platform, attemptId);
    if (names.some((candidate) => LAUNCH_ARTIFACT_PATTERN.test(candidate)
      && candidate.includes(attemptId))) {
      throw new Error("RUNTIME_LAUNCH_ARTIFACT_INVALID");
    }
    if (legacyMatch[2] === "json") {
      existing.legacyClaimPath = pathApi(platform).resolve(paths.root, name);
    } else {
      existing.legacyCandidatePath = pathApi(platform).resolve(paths.root, name);
    }
    attempts.set(attemptId, existing);
  }
  return [...attempts.values()].sort((left, right) => left.attemptId.localeCompare(right.attemptId));
}

async function readSafeLaunchArtifact(
  path: string,
  unsafeCode: string,
  filesystem: RuntimeFileSystem,
): Promise<string | null> {
  try {
    const identity = await filesystem.lstat(path);
    if (identity.isSymbolicLink?.() || (identity.isFile && !identity.isFile())) {
      throw new Error(unsafeCode);
    }
    return await filesystem.readFile(path, "utf8");
  } catch (error) {
    if (isMissingFile(error)) return null;
    throw error;
  }
}

async function readPendingLaunchToken(
  attempt: RuntimeLaunchAttempt,
  filesystem: RuntimeFileSystem,
): Promise<boolean> {
  const raw = await readSafeLaunchArtifact(
    attempt.pendingPath,
    "RUNTIME_LAUNCH_PENDING_UNSAFE",
    filesystem,
  );
  if (raw === null) return false;
  try {
    if (!isPendingLaunchToken(JSON.parse(raw), attempt)) {
      throw new Error("RUNTIME_LAUNCH_PENDING_INVALID");
    }
  } catch (error) {
    if (error instanceof Error && error.message === "RUNTIME_LAUNCH_PENDING_INVALID") throw error;
    throw new Error("RUNTIME_LAUNCH_PENDING_INVALID", { cause: error });
  }
  return true;
}

async function waitForBrokerProcessClaim(
  attempt: RuntimeLaunchAttempt,
  platform: SupportedPlatform,
  filesystem: RuntimeFileSystem,
  deadline: number,
  now: () => number,
  sleep: (milliseconds: number) => Promise<void>,
): Promise<OwnedProcessClaim> {
  while (true) {
    if (!await readPendingLaunchToken(attempt, filesystem)) {
      throw new Error("RUNTIME_LAUNCH_LEASE_REVOKED");
    }
    const raw = await readSafeLaunchArtifact(
      attempt.brokerClaimPath,
      "RUNTIME_LAUNCH_BROKER_CLAIM_UNSAFE",
      filesystem,
    );
    if (raw !== null) {
      try {
        const claim = validateOwnedProcessClaim(JSON.parse(raw), attempt, platform);
        if (claim.pid !== process.pid) throw new Error("RUNTIME_LAUNCH_BROKER_CLAIM_INVALID");
        return claim;
      } catch (error) {
        if (!(error instanceof SyntaxError)) {
          if (error instanceof Error && error.message === "RUNTIME_LAUNCH_BROKER_CLAIM_UNSAFE") throw error;
          throw new Error("RUNTIME_LAUNCH_BROKER_CLAIM_INVALID", { cause: error });
        }
      }
    }
    if (now() >= deadline) throw new Error("RUNTIME_LAUNCH_BROKER_CLAIM_TIMEOUT");
    await sleep(Math.min(10, Math.max(1, deadline - now())));
  }
}

async function readRuntimeLaunchClaim(
  attempt: RuntimeLaunchAttempt,
  paths: RuntimePaths,
  platform: SupportedPlatform,
  filesystem: RuntimeFileSystem,
): Promise<OwnedProcessClaim | null> {
  assertLaunchAttempt(attempt, paths, platform);
  try {
    const raw = await readSafeLaunchArtifact(
      attempt.claimPath,
      "RUNTIME_LAUNCH_CLAIM_UNSAFE",
      filesystem,
    );
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    return validateOwnedProcessClaim(value, attempt, platform);
  } catch (error) {
    if (isMissingFile(error)) return null;
    if (error instanceof SyntaxError) throw new Error("RUNTIME_LAUNCH_CLAIM_INVALID");
    throw error;
  }
}

async function readLegacyRuntimeLaunchClaim(
  attempt: RuntimeLaunchAttempt,
  paths: RuntimePaths,
  platform: SupportedPlatform,
  filesystem: RuntimeFileSystem,
): Promise<OwnedProcessClaim | null> {
  assertLaunchAttempt(attempt, paths, platform);
  if (!attempt.legacyClaimPath) return null;
  try {
    const raw = await readSafeLaunchArtifact(
      attempt.legacyClaimPath,
      "RUNTIME_LAUNCH_CLAIM_UNSAFE",
      filesystem,
    );
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    if (isPendingLaunchToken(value, attempt)) return null;
    return validateOwnedProcessClaim(value, attempt, platform);
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("RUNTIME_LAUNCH_CLAIM_INVALID");
    throw error;
  }
}

async function readRuntimeLaunchLease(
  attempt: RuntimeLaunchAttempt,
  paths: RuntimePaths,
  platform: SupportedPlatform,
  filesystem: RuntimeFileSystem,
): Promise<boolean> {
  assertLaunchAttempt(attempt, paths, platform);
  try {
    const raw = await readSafeLaunchArtifact(
      attempt.leasePath,
      "RUNTIME_LAUNCH_LEASE_UNSAFE",
      filesystem,
    );
    if (raw === null) return false;
    if (!isPendingLaunchToken(JSON.parse(raw), attempt)) {
      throw new Error("RUNTIME_LAUNCH_LEASE_INVALID");
    }
    return true;
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("RUNTIME_LAUNCH_LEASE_INVALID");
    throw error;
  }
}

function launchLeaseError(code: string, cause?: unknown): Error {
  return cause === undefined ? new Error(code) : new Error(code, { cause });
}

export async function acquireRuntimeLaunchLease(
  options: AcquireRuntimeLaunchLeaseOptions,
): Promise<OwnedProcessClaim> {
  const platform = supportedPlatform(options.platform ?? process.platform);
  const filesystem = options.filesystem ?? nodeFileSystem;
  const attempt = launchAttemptPaths(options.paths, platform, options.attemptId);
  assertRuntimePaths(options.paths, platform);

  let pendingRaw: string | null;
  try {
    pendingRaw = await readSafeLaunchArtifact(
      attempt.pendingPath,
      "RUNTIME_LAUNCH_PENDING_UNSAFE",
      filesystem,
    );
  } catch (error) {
    throw launchLeaseError("RUNTIME_LAUNCH_LEASE_REVOKED", error);
  }
  if (pendingRaw === null) {
    await filesystem.rm(attempt.brokerClaimPath, { force: true }).catch(() => undefined);
    throw new Error("RUNTIME_LAUNCH_LEASE_REVOKED");
  }
  try {
    if (!isPendingLaunchToken(JSON.parse(pendingRaw), attempt)) {
      throw new Error("RUNTIME_LAUNCH_PENDING_INVALID");
    }
  } catch (error) {
    throw launchLeaseError("RUNTIME_LAUNCH_PENDING_INVALID", error);
  }

  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  const getProcessIdentity = options.getProcessIdentity
    ?? ((pid: number, signal?: AbortSignal) => defaultGetProcessIdentity(
      pid,
      platform,
      options.runCommand ?? runDirect,
      signal,
    ));
  let claim: OwnedProcessClaim;
  if (options.useBrokerClaim) {
    try {
      const identityDeadline = options.deadline
        ?? now() + (options.brokerClaimTimeoutMs ?? DEFAULT_BROKER_CLAIM_TIMEOUT_MS);
      const identityAbort = new AbortController();
      const identityPromise = runBeforeDeadline(
        (signal) => getProcessIdentity(
          process.pid,
          AbortSignal.any([signal, identityAbort.signal]),
        ),
        identityDeadline,
        now,
        "RUNTIME_LAUNCH_BROKER_CLAIM_TIMEOUT",
      );
      const identityOutcome = identityPromise.then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      );
      let brokerClaim: OwnedProcessClaim;
      let creationIdentity: string | null;
      try {
        brokerClaim = await waitForBrokerProcessClaim(
          attempt,
          platform,
          filesystem,
          identityDeadline,
          now,
          sleep,
        );
        const observedIdentity = await identityOutcome;
        if (!observedIdentity.ok) throw observedIdentity.error;
        creationIdentity = observedIdentity.value;
      } catch (error) {
        identityAbort.abort(error);
        await identityOutcome;
        throw error;
      }
      if (!creationIdentity) throw new Error("RUNTIME_PROCESS_IDENTITY_FAILED");
      if (creationIdentity !== brokerClaim.creationIdentity) {
        throw new Error("RUNTIME_LAUNCH_BROKER_IDENTITY_MISMATCH");
      }
      claim = brokerClaim;
    } catch (error) {
      try {
        await filesystem.rm(attempt.brokerClaimPath, { force: true });
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          "Runtime broker claim validation and exact cleanup failed.",
        );
      }
      throw error;
    }
  } else {
    claim = await (async () => {
      const creationIdentity = await getProcessIdentity(process.pid);
      if (!creationIdentity) throw new Error("RUNTIME_PROCESS_IDENTITY_FAILED");
      return validateOwnedProcessClaim({
        attemptId: attempt.attemptId,
        pid: process.pid,
        creationIdentity,
        createdAt: new Date().toISOString(),
      }, attempt, platform);
    })();
  }

  let claimWritten = false;
  let leaseLinked = false;
  try {
    await filesystem.writeFile(attempt.claimPath, `${JSON.stringify(claim)}\n`, {
      encoding: "utf8",
      flag: "wx",
      mode: platform === "darwin" ? 0o600 : undefined,
    });
    claimWritten = true;
    try {
      await filesystem.link(attempt.pendingPath, attempt.leasePath);
      leaseLinked = true;
    } catch (error) {
      if (isMissingFile(error)) throw launchLeaseError("RUNTIME_LAUNCH_LEASE_REVOKED", error);
      throw launchLeaseError("RUNTIME_LAUNCH_LEASE_UNAVAILABLE", error);
    }
    const [pendingIdentity, leaseIdentity] = await Promise.all([
      filesystem.lstat(attempt.pendingPath),
      filesystem.lstat(attempt.leasePath),
    ]);
    if (pendingIdentity.isSymbolicLink?.() || leaseIdentity.isSymbolicLink?.()
      || (pendingIdentity.isFile && !pendingIdentity.isFile())
      || (leaseIdentity.isFile && !leaseIdentity.isFile())
      || !sameFileIdentity(pendingIdentity, leaseIdentity)) {
      throw new Error("RUNTIME_LAUNCH_LEASE_INVALID");
    }
    if (!await readRuntimeLaunchLease(attempt, options.paths, platform, filesystem)) {
      throw new Error("RUNTIME_LAUNCH_LEASE_INVALID");
    }
    await filesystem.rm(attempt.brokerClaimPath, { force: true });
    return claim;
  } catch (error) {
    const cleanupFailures: unknown[] = [];
    if (options.useBrokerClaim) {
      await filesystem.rm(attempt.brokerClaimPath, { force: true }).catch((cleanupError) => {
        cleanupFailures.push(cleanupError);
      });
    }
    if (leaseLinked) {
      await filesystem.rm(attempt.leasePath, { force: true }).catch((cleanupError) => {
        cleanupFailures.push(cleanupError);
      });
    }
    if (claimWritten) {
      await filesystem.rm(attempt.claimPath, { force: true }).catch((cleanupError) => {
        cleanupFailures.push(cleanupError);
      });
    }
    if (cleanupFailures.length > 0) {
      throw new AggregateError(
        [error, ...cleanupFailures],
        "Runtime launch lease acquisition and exact artifact cleanup failed.",
      );
    }
    if (isMissingFile(error)) throw launchLeaseError("RUNTIME_LAUNCH_LEASE_REVOKED", error);
    throw error;
  }
}

async function removeRuntimeLaunchClaim(
  attempt: RuntimeLaunchAttempt,
  paths: RuntimePaths,
  platform: SupportedPlatform,
  filesystem: RuntimeFileSystem,
): Promise<void> {
  assertLaunchAttempt(attempt, paths, platform);
  const failures: unknown[] = [];
  const targets = [
    attempt.pendingPath,
    attempt.legacyClaimPath,
    attempt.brokerClaimPath,
    attempt.leasePath,
    attempt.claimPath,
    attempt.legacyCandidatePath,
  ].filter((target): target is string => target !== undefined);
  for (const target of targets) {
    try {
      await filesystem.rm(target, { force: true });
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) {
    throw new AggregateError(failures, "Runtime launch claim cleanup failed.");
  }
}

export async function removeRuntime(
  paths: RuntimePaths,
  expectedInstanceId: string,
  platform: NodeJS.Platform = process.platform,
  filesystem: RuntimeFileSystem = nodeFileSystem
): Promise<boolean> {
  const current = await readRuntime(paths, platform, filesystem);
  if (!current || current.instanceId !== expectedInstanceId) return false;
  await filesystem.rm(paths.runtime, { force: true });
  return true;
}

async function removeStaleRuntime(
  paths: RuntimePaths,
  platform: SupportedPlatform,
  filesystem: RuntimeFileSystem
): Promise<void> {
  assertRuntimePaths(paths, platform);
  await filesystem.rm(paths.runtime, { force: true });
}

async function readRuntimeLockOwner(
  paths: RuntimePaths,
  filesystem: RuntimeFileSystem
): Promise<RuntimeLockOwner | null> {
  return readLockOwnerAt(paths.runtimeLock, filesystem);
}

async function readLockOwnerAt(
  lockPath: string,
  filesystem: RuntimeFileSystem
): Promise<RuntimeLockOwner | null> {
  try {
    const parsed: unknown = JSON.parse(await filesystem.readFile(lockPath, "utf8"));
    return isRuntimeLockOwner(parsed) ? parsed : null;
  } catch (error) {
    if (isMissingFile(error) || error instanceof SyntaxError) return null;
    throw error;
  }
}

function sameFileIdentity(left: RuntimeFileStat, right: RuntimeFileStat): boolean {
  return left.dev === right.dev
    && left.ino === right.ino
    && left.size === right.size
    && left.mtimeMs === right.mtimeMs;
}

async function observeRuntimeLock(
  lockPath: string,
  filesystem: RuntimeFileSystem
): Promise<RuntimeLockObservation | null> {
  try {
    const before = await filesystem.stat(lockPath);
    const raw = await filesystem.readFile(lockPath, "utf8");
    const after = await filesystem.stat(lockPath);
    if (!sameFileIdentity(before, after)) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
    return {
      identity: after,
      owner: isRuntimeLockOwner(parsed) ? parsed : null,
      raw
    };
  } catch (error) {
    if (isMissingFile(error)) return null;
    throw error;
  }
}

function recoveryClaimPath(paths: RuntimePaths, observation: RuntimeLockObservation): string {
  const fingerprint = createHash("sha256")
    .update(`${observation.identity.dev}:${observation.identity.ino}:${observation.identity.size}:${observation.identity.mtimeMs}:`)
    .update(observation.raw)
    .digest("hex");
  return `${paths.runtimeLock}.recovery-${fingerprint}`;
}

function sameLockObservation(
  left: RuntimeLockObservation | null,
  right: RuntimeLockObservation
): boolean {
  return !!left
    && sameFileIdentity(left.identity, right.identity)
    && left.raw === right.raw;
}

async function restoreQuarantinedOwner(
  ownerPath: string,
  quarantinePath: string,
  filesystem: RuntimeFileSystem
): Promise<void> {
  try {
    await filesystem.link(quarantinePath, ownerPath);
  } catch (error) {
    if (!isExistingFile(error)) return;
  }
  await filesystem.rm(quarantinePath, { force: true }).catch(() => undefined);
}

async function transferDeadRecoveryOwner(
  ownerPath: string,
  observation: RuntimeLockObservation,
  filesystem: RuntimeFileSystem
): Promise<boolean> {
  const quarantinePath = `${ownerPath}.transfer-${randomUUID()}`;
  try {
    await filesystem.rename(ownerPath, quarantinePath);
  } catch (error) {
    if (isMissingFile(error)) return false;
    throw error;
  }

  const moved = await observeRuntimeLock(quarantinePath, filesystem);
  if (!sameLockObservation(moved, observation)) {
    await restoreQuarantinedOwner(ownerPath, quarantinePath, filesystem);
    return false;
  }
  await filesystem.rm(quarantinePath, { force: true });
  return true;
}

interface RecoveryClaimLease {
  isCurrent(): Promise<boolean>;
  release(): Promise<void>;
}

async function acquireRecoveryClaimLease(
  claimPath: string,
  platform: SupportedPlatform,
  deadline: number,
  now: () => number,
  filesystem: RuntimeFileSystem,
  processExists: (pid: number, signal?: AbortSignal) => Promise<boolean>
): Promise<RecoveryClaimLease | null> {
  const ownerPath = `${claimPath}.owner`;
  const owner: RuntimeLockOwner = {
    pid: process.pid,
    ownerId: randomUUID(),
    startedAt: new Date().toISOString()
  };
  const candidatePath = `${ownerPath}.candidate-${owner.ownerId}`;
  const candidate = await filesystem.open(candidatePath, "wx", platform === "darwin" ? 0o600 : undefined);
  try {
    await candidate.writeFile(JSON.stringify(owner));
  } finally {
    await candidate.close();
  }

  try {
    await filesystem.link(candidatePath, ownerPath);
  } catch (error) {
    if (!isExistingFile(error)) throw error;
    const observation = await observeRuntimeLock(ownerPath, filesystem);
    if (!observation) return null;
    const stale = observation.owner
      ? !await runBeforeDeadline(
        (signal) => processExists(observation.owner!.pid, signal),
        deadline,
        now,
        "RUNTIME_LOCK_TIMEOUT"
      )
      : Date.now() - observation.identity.mtimeMs >= MALFORMED_LOCK_GRACE_MS;
    if (!stale || !await transferDeadRecoveryOwner(ownerPath, observation, filesystem)) return null;
    try {
      await filesystem.link(candidatePath, ownerPath);
    } catch (replacementError) {
      if (!isExistingFile(replacementError)) throw replacementError;
      return null;
    }
  } finally {
    await filesystem.rm(candidatePath, { force: true }).catch(() => undefined);
  }

  let released = false;
  return {
    isCurrent: async () => sameLockOwner(await readLockOwnerAt(ownerPath, filesystem), owner),
    release: async () => {
      if (released) return;
      released = true;
      if (sameLockOwner(await readLockOwnerAt(ownerPath, filesystem), owner)) {
        await filesystem.rm(ownerPath, { force: true });
      }
    }
  };
}

async function cleanupOrphanedRecoveryClaim(
  paths: RuntimePaths,
  claimPath: string,
  platform: SupportedPlatform,
  deadline: number,
  now: () => number,
  filesystem: RuntimeFileSystem,
  processExists: (pid: number, signal?: AbortSignal) => Promise<boolean>
): Promise<void> {
  const lease = await acquireRecoveryClaimLease(
    claimPath,
    platform,
    deadline,
    now,
    filesystem,
    processExists
  );
  if (!lease) return;

  try {
    const claimed = await observeRuntimeLock(claimPath, filesystem);
    if (!claimed || recoveryClaimPath(paths, claimed) !== claimPath) return;
    const current = await observeRuntimeLock(claimPath, filesystem);
    if (!await lease.isCurrent() || !sameLockObservation(current, claimed)) return;
    if (!await lease.isCurrent()) return;
    await filesystem.rm(claimPath, { force: true });
  } finally {
    await lease.release().catch(() => undefined);
  }
}

async function cleanupOrphanedRecoveryArtifacts(
  paths: RuntimePaths,
  platform: SupportedPlatform,
  deadline: number,
  now: () => number,
  filesystem: RuntimeFileSystem,
  processExists: (pid: number, signal?: AbortSignal) => Promise<boolean>
): Promise<void> {
  const prefix = `${basename(paths.runtimeLock)}.recovery-`;
  const claimPaths = new Set<string>();
  for (const entry of await filesystem.readdir(dirname(paths.runtimeLock))) {
    if (!entry.startsWith(prefix)) continue;
    const suffix = entry.slice(prefix.length);
    const fingerprint = suffix.endsWith(".owner") ? suffix.slice(0, -".owner".length) : suffix;
    if (!/^[0-9a-f]{64}$/.test(fingerprint)) continue;
    claimPaths.add(`${paths.runtimeLock}.recovery-${fingerprint}`);
  }
  for (const claimPath of claimPaths) {
    await cleanupOrphanedRecoveryClaim(
      paths,
      claimPath,
      platform,
      deadline,
      now,
      filesystem,
      processExists
    );
  }
}

async function recoverObservedRuntimeLock(
  paths: RuntimePaths,
  observation: RuntimeLockObservation,
  platform: SupportedPlatform,
  deadline: number,
  now: () => number,
  filesystem: RuntimeFileSystem,
  processExists: (pid: number, signal?: AbortSignal) => Promise<boolean>
): Promise<boolean> {
  const claimPath = recoveryClaimPath(paths, observation);
  const lease = await acquireRecoveryClaimLease(
    claimPath,
    platform,
    deadline,
    now,
    filesystem,
    processExists
  );
  if (!lease) return false;

  try {
    try {
      await filesystem.link(paths.runtimeLock, claimPath);
    } catch (error) {
      if (isMissingFile(error)) return false;
      if (!isExistingFile(error)) throw error;
    }
    const [current, claimed] = await Promise.all([
      observeRuntimeLock(paths.runtimeLock, filesystem),
      observeRuntimeLock(claimPath, filesystem)
    ]);
    if (!await lease.isCurrent()
      || !sameLockObservation(current, observation)
      || !sameLockObservation(claimed, observation)) {
      return false;
    }
    if (!await lease.isCurrent()) return false;
    await filesystem.rm(paths.runtimeLock, { force: true });
    return true;
  } finally {
    if (await lease.isCurrent().catch(() => false)) {
      const claimed = await observeRuntimeLock(claimPath, filesystem).catch(() => null);
      if (sameLockObservation(claimed, observation)) {
        await filesystem.rm(claimPath, { force: true }).catch(() => undefined);
      }
    }
    await lease.release().catch(() => undefined);
  }
}

async function runBeforeDeadline<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  deadline: number,
  now: () => number,
  timeoutCode: RuntimeTimeoutCode
): Promise<T> {
  const remaining = deadline - now();
  if (remaining <= 0) throw new Error(timeoutCode);
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      controller.abort(new Error(timeoutCode));
      reject(new Error(timeoutCode));
    }, remaining);
  });
  try {
    return await Promise.race([operation(controller.signal), expired]);
  } catch (error) {
    if (controller.signal.aborted) throw new Error(timeoutCode);
    throw error;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function defaultProcessExists(
  pid: number,
  platform: SupportedPlatform,
  runner: typeof runDirect,
  signal?: AbortSignal
): Promise<boolean> {
  const signalZero = (): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error
        ? (error as NodeJS.ErrnoException).code
        : undefined;
      if (code === "EPERM") return true;
      if (code === "ESRCH") return false;
      throw new RuntimeProcessProbeError(error);
    }
  };
  let result;
  try {
    result = platform === "win32"
      ? await runner({
        command: "tasklist.exe",
        args: ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"],
        shell: false
      }, undefined, signal)
      : await runner({
        command: "ps",
        args: ["-p", String(pid), "-o", "pid="],
        shell: false
      }, undefined, signal);
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) throw error;
    if (platform === "win32") return signalZero();
    throw error;
  }
  if (result.exitCode !== 0) {
    if (platform !== "win32") return false;
    return signalZero();
  }
  if (platform === "win32") {
    return result.stdout.match(/^"[^"]+","(\d+)"/m)?.[1] === String(pid);
  }
  return result.stdout.trim() === String(pid);
}

async function defaultGetProcessIdentity(
  pid: number,
  platform: SupportedPlatform,
  runner: typeof runDirect,
  signal?: AbortSignal,
): Promise<string | null> {
  if (signal?.aborted) throw signal.reason;
  if (platform === "win32") {
    const script = [
      "$ErrorActionPreference = 'Stop'",
      `$process = Get-Process -Id ${pid} -ErrorAction SilentlyContinue`,
      "if ($null -eq $process) { exit 3 }",
      "$process.Refresh()",
      "[Console]::Out.Write('win32:' + $process.StartTime.ToUniversalTime().Ticks)",
    ].join("\n");
    const result = await runner(buildPowerShellCommand(script), undefined, signal);
    if (result.exitCode === 3) return null;
    if (result.exitCode !== 0) {
      throw Object.assign(new Error("RUNTIME_PROCESS_IDENTITY_FAILED"), {
        pid,
        stderr: result.stderr,
      });
    }
    const identity = result.stdout.trim();
    if (!/^win32:[1-9]\d*$/.test(identity)) throw new Error("RUNTIME_PROCESS_IDENTITY_INVALID");
    return identity;
  }
  const result = await runner({
    command: "ps",
    args: ["-p", String(pid), "-o", "lstart=", "-o", "comm="],
    shell: false,
  }, undefined, signal);
  if (result.exitCode !== 0 || result.stdout.trim() === "") return null;
  return `darwin:${result.stdout.trim().replace(/\s+/g, " ")}`;
}

async function defaultTerminateProcess(
  claim: OwnedProcessClaim,
  platform: SupportedPlatform,
  runner: typeof runDirect,
  getProcessIdentity: (pid: number, signal?: AbortSignal) => Promise<string | null>,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) throw signal.reason;
  // Native CLI termination is not compare-and-kill atomic. Re-read the creation
  // identity immediately before the shell-free kill and never act on a mismatch.
  if (await getProcessIdentity(claim.pid, signal) !== claim.creationIdentity) return;
  if (platform === "win32") {
    const result = await runner({
      command: "taskkill.exe",
      args: ["/PID", String(claim.pid), "/T", "/F"],
      shell: false,
    }, undefined, signal);
    if (result.exitCode !== 0) {
      throw Object.assign(new Error("RUNTIME_PROCESS_TERMINATION_FAILED"), {
        pid: claim.pid,
        stderr: result.stderr,
      });
    }
    return;
  }
  try {
    process.kill(claim.pid, "SIGKILL");
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error
      ? (error as NodeJS.ErrnoException).code
      : undefined;
    if (code !== "ESRCH") throw error;
  }
}

function buildPowerShellCommand(script: string): DirectCommand {
  return {
    command: "powershell.exe",
    args: [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      Buffer.from(script, "utf16le").toString("base64"),
    ],
    shell: false,
  };
}

function powerShellLiteral(value: string): string {
  return "'" + value.replace(/'/g, "''") + "'";
}

function buildWindowsServerBrokerCommand(
  execPath: string,
  serverEntry: string,
  attempt: RuntimeLaunchAttempt,
): DirectCommand {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$serverEntry = " + powerShellLiteral(serverEntry),
    "$attemptId = " + powerShellLiteral(attempt.attemptId),
    "$pendingPath = " + powerShellLiteral(attempt.pendingPath),
    "$brokerClaimPath = " + powerShellLiteral(attempt.brokerClaimPath),
    "$serverArgument = '\"' + $serverEntry + '\"'",
    "$process = $null",
    "try {",
    "  if (-not (Test-Path -LiteralPath $pendingPath -PathType Leaf)) { exit 3 }",
    "  $process = Start-Process -FilePath " + powerShellLiteral(execPath)
      + " -ArgumentList @($serverArgument) -WorkingDirectory "
      + powerShellLiteral(dirname(serverEntry))
      + " -WindowStyle Hidden -PassThru",
    "  $process.Refresh()",
    "  if (-not (Test-Path -LiteralPath $pendingPath -PathType Leaf)) {",
    "    Stop-Process -InputObject $process -Force -ErrorAction SilentlyContinue",
    "    exit 3",
    "  }",
    "  $claim = [ordered]@{",
    "    attemptId = $attemptId",
    "    pid = $process.Id",
    "    creationIdentity = 'win32:' + $process.StartTime.ToUniversalTime().Ticks",
    "    createdAt = [DateTime]::UtcNow.ToString('o')",
    "  }",
    "  $claimJson = $claim | ConvertTo-Json -Compress",
    "  $encoding = New-Object System.Text.UTF8Encoding($false)",
    "  $stream = [IO.File]::Open($brokerClaimPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)",
    "  try {",
    "    $writer = New-Object IO.StreamWriter($stream, $encoding)",
    "    try { $writer.Write($claimJson); $writer.Flush() } finally { $writer.Dispose() }",
    "  } finally { if ($null -ne $stream) { $stream.Dispose() } }",
    "} catch {",
    "  if ($null -ne $process) { Stop-Process -InputObject $process -Force -ErrorAction SilentlyContinue }",
    "  throw",
    "}",
  ].join("\n");
  return buildPowerShellCommand(script);
}

async function defaultHealthCheck(
  descriptor: RuntimeDescriptor,
  fetcher: RuntimeFetch,
  signal?: AbortSignal
): Promise<RuntimeHealth | null> {
  try {
    const response = await fetcher(`http://127.0.0.1:${descriptor.port}/api/v1/health`, {
      headers: { "x-taskboard-instance": descriptor.instanceId },
      signal
    });
    if (!response.ok) return null;
    const value: unknown = await response.json();
    if (!value || typeof value !== "object" || typeof (value as RuntimeHealth).instanceId !== "string") return null;
    return { instanceId: (value as RuntimeHealth).instanceId };
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
}

async function acquireRuntimeLock(
  paths: RuntimePaths,
  platform: SupportedPlatform,
  deadline: number,
  now: () => number,
  sleep: (milliseconds: number) => Promise<void>,
  pollIntervalMs: number,
  filesystem: RuntimeFileSystem,
  processExists: (pid: number, signal?: AbortSignal) => Promise<boolean>
): Promise<RuntimeLock> {
  assertRuntimePaths(paths, platform);
  await filesystem.mkdir(dirname(paths.runtimeLock), { recursive: true });
  const owner: RuntimeLockOwner = {
    pid: process.pid,
    ownerId: randomUUID(),
    startedAt: new Date().toISOString()
  };
  const candidatePath = `${paths.runtimeLock}.candidate-${owner.ownerId}`;
  const candidate = await filesystem.open(candidatePath, "wx", platform === "darwin" ? 0o600 : undefined);
  try {
    await candidate.writeFile(JSON.stringify(owner));
  } finally {
    await candidate.close();
  }

  try {
    while (true) {
      try {
        await filesystem.link(candidatePath, paths.runtimeLock);
        await cleanupOrphanedRecoveryArtifacts(
          paths,
          platform,
          deadline,
          now,
          filesystem,
          processExists
        ).catch(() => undefined);
        await filesystem.rm(candidatePath, { force: true }).catch(() => undefined);
        let released = false;
        return {
          release: async () => {
            if (released) return;
            released = true;
            if (sameLockOwner(await readRuntimeLockOwner(paths, filesystem), owner)) {
              await filesystem.rm(paths.runtimeLock, { force: true });
            }
          }
        };
      } catch (error) {
        if (!isExistingFile(error)) throw error;
        if (now() >= deadline) throw new Error("RUNTIME_LOCK_TIMEOUT");
        const observation = await observeRuntimeLock(paths.runtimeLock, filesystem);
        if (observation) {
          let stale = false;
          if (observation.owner) {
            stale = !await runBeforeDeadline(
              (signal) => processExists(observation.owner!.pid, signal),
              deadline,
              now,
              "RUNTIME_LOCK_TIMEOUT"
            );
          } else {
            stale = Date.now() - observation.identity.mtimeMs >= MALFORMED_LOCK_GRACE_MS;
          }
          if (stale && await recoverObservedRuntimeLock(
            paths,
            observation,
            platform,
            deadline,
            now,
            filesystem,
            processExists
          )) continue;
        }
        await sleep(Math.min(pollIntervalMs, Math.max(1, deadline - now())));
      }
    }
  } catch (error) {
    await filesystem.rm(candidatePath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function waitForHealthyDescriptor(
  options: ResolvedRuntimeOptions,
  deadline: number
): Promise<RuntimeDescriptor> {
  while (true) {
    const descriptor = await runBeforeDeadline(
      () => options.readDescriptor(),
      deadline,
      options.now,
      "RUNTIME_START_TIMEOUT"
    );
    if (descriptor && await verifyResolvedRuntime(descriptor, options, deadline, "RUNTIME_START_TIMEOUT")) {
      return descriptor;
    }
    if (options.now() >= deadline) throw new Error("RUNTIME_START_TIMEOUT");
    await options.sleep(Math.min(options.pollIntervalMs, Math.max(1, deadline - options.now())));
  }
}

function resolveRuntimeOptions(options: RuntimeControllerOptions): ResolvedRuntimeOptions {
  const platform = supportedPlatform(options.platform ?? process.platform);
  assertRuntimePaths(options.paths, platform);
  const startupTimeoutMs = options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
  const stopTimeoutMs = options.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  if (startupTimeoutMs <= 0 || stopTimeoutMs <= 0 || pollIntervalMs <= 0) {
    throw new Error("RUNTIME_TIMEOUT_INVALID");
  }
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  const fetcher = options.fetch ?? globalThis.fetch;
  const runCommand = options.runCommand ?? runDirect;
  const filesystem = options.filesystem ?? nodeFileSystem;
  const readDescriptor = options.readDescriptor ?? (() => readRuntime(options.paths, platform, filesystem));
  const processExists = options.processExists
    ?? ((pid, signal) => defaultProcessExists(pid, platform, runCommand, signal));
  const healthCheck = options.healthCheck ?? ((descriptor, signal) => defaultHealthCheck(descriptor, fetcher, signal));
  const getProcessIdentity = options.getProcessIdentity
    ?? ((pid, signal) => defaultGetProcessIdentity(pid, platform, runCommand, signal));
  const terminateProcess = options.terminateProcess
    ?? ((claim, signal) => defaultTerminateProcess(
      claim,
      platform,
      runCommand,
      getProcessIdentity,
      signal,
    ));
  const acquireLock = options.acquireLock
    ? (deadline: number) => options.acquireLock!(deadline)
    : (deadline: number) => acquireRuntimeLock(
      options.paths,
      platform,
      deadline,
      now,
      sleep,
      pollIntervalMs,
      filesystem,
      processExists
    );
  const removeStaleDescriptor = options.removeStaleDescriptor
    ?? (() => removeStaleRuntime(options.paths, platform, filesystem));
  const createLaunchAttempt = options.createLaunchAttempt
    ?? (() => createRuntimeLaunchAttempt(options.paths, platform, filesystem));
  const listLaunchAttempts = options.listLaunchAttempts
    ?? (() => listRuntimeLaunchAttempts(options.paths, platform, filesystem));
  const baseRevokeLaunchAttempt = options.revokeLaunchAttempt
    ?? (async (attempt: RuntimeLaunchAttempt) => {
      assertLaunchAttempt(attempt, options.paths, platform);
      const failures: unknown[] = [];
      for (const target of [attempt.pendingPath, attempt.legacyClaimPath]) {
        if (!target) continue;
        await filesystem.rm(target, { force: true }).catch((error) => failures.push(error));
      }
      if (failures.length === 1) throw failures[0];
      if (failures.length > 1) {
        throw new AggregateError(failures, "Runtime launch pending-token revocation failed.");
      }
    });
  const readLaunchClaim = options.readLaunchClaim
    ?? ((attempt) => readRuntimeLaunchClaim(attempt, options.paths, platform, filesystem));
  const readLaunchLease = options.readLaunchLease
    ?? ((attempt) => readRuntimeLaunchLease(attempt, options.paths, platform, filesystem));
  const removeLaunchClaim = options.removeLaunchClaim
    ?? ((attempt) => removeRuntimeLaunchClaim(attempt, options.paths, platform, filesystem));
  let activeLaunch: {
    attemptId: string;
    child: RuntimeSpawnedProcess;
    closed: Promise<void> | null;
    isClosed: () => boolean;
    spawnError: () => unknown;
    exitCode: () => number | null | undefined;
  } | undefined;
  const revokeLaunchAttempt = async (attempt: RuntimeLaunchAttempt, deadline: number): Promise<void> => {
    await runBeforeDeadline(
      () => baseRevokeLaunchAttempt(attempt),
      deadline,
      now,
      "RUNTIME_START_CLEANUP_TIMEOUT",
    );
  };
  const cleanupRetainedLaunch = async (
    attempt: RuntimeLaunchAttempt,
    deadline: number,
  ): Promise<void> => {
    if (activeLaunch?.attemptId !== attempt.attemptId) return;
    const retained = activeLaunch;
    try {
      retained.child.kill("SIGKILL");
    } catch (error) {
      // Preserve the handle so a later cleanup phase can retry the exact child.
      throw error;
    }
    if (retained.closed && !retained.isClosed()) {
      try {
        await runBeforeDeadline(
          () => retained.closed!,
          deadline,
          now,
          "RUNTIME_START_CLEANUP_TIMEOUT",
        );
      } catch (error) {
        if (retained.isClosed() && activeLaunch === retained) activeLaunch = undefined;
        throw error;
      }
    }
    if (activeLaunch === retained) activeLaunch = undefined;
  };
  const spawnServer = options.spawnServer
    ? (attempt: RuntimeLaunchAttempt, deadline: number, signal?: AbortSignal) => options.spawnServer!(
      attempt,
      deadline,
      signal,
    )
    : async (attempt: RuntimeLaunchAttempt, deadline: number, signal?: AbortSignal) => {
    if (!options.serverEntry || !pathApi(platform).isAbsolute(options.serverEntry)) {
      throw new Error("SERVER_ENTRY_MUST_BE_ABSOLUTE");
    }
    const execPath = options.execPath ?? process.execPath;
    const spawn = options.spawn ?? (nodeSpawn as RuntimeSpawn);
    const launchCommand = platform === "win32"
      ? buildWindowsServerBrokerCommand(execPath, options.serverEntry, attempt)
      : { command: execPath, args: [options.serverEntry], shell: false as const };
    const child = spawn(launchCommand.command, launchCommand.args, {
      detached: platform !== "win32",
      env: {
        ...process.env,
        PLUGIN_DATA: options.paths.root,
        TASKBOARD_LAUNCH_ATTEMPT_ID: attempt.attemptId,
        TASKBOARD_LAUNCH_BROKER_CLAIM: platform === "win32" ? "1" : undefined,
        TASKBOARD_LAUNCH_DEADLINE_MS: String(deadline),
      },
      shell: false,
      stdio: "ignore",
      windowsHide: true
    });
    let closed = false;
    let childError: unknown;
    let childExitCode: number | null | undefined;
    let closePromise: Promise<void> | null = null;
    if (child.once) {
      closePromise = new Promise((resolve) => {
        child.once!("error", (error) => {
          childError = error;
        });
        child.once!("close", (...args) => {
          childExitCode = typeof args[0] === "number" || args[0] === null
            ? args[0]
            : undefined;
          closed = true;
          resolve();
        });
      });
    }
    const retained = {
      attemptId: attempt.attemptId,
      child,
      closed: closePromise,
      isClosed: () => closed,
      spawnError: () => childError,
      exitCode: () => childExitCode,
    };
    activeLaunch = retained;
    if (!child.pid) throw new Error("RUNTIME_SPAWN_FAILED");
    while (true) {
      if (signal?.aborted) throw signal.reason;
      if (retained.spawnError() !== undefined) {
        throw new Error("RUNTIME_SPAWN_FAILED", { cause: retained.spawnError() });
      }
      if (retained.isClosed()
        && (platform !== "win32" || retained.exitCode() !== 0)) {
        throw new Error("RUNTIME_SPAWN_FAILED");
      }
      const leased = await readLaunchLease(attempt);
      if (leased && (platform !== "win32" || retained.isClosed())) {
        const claim = await readLaunchClaim(attempt);
        if (!claim || (platform !== "win32" && claim.pid !== child.pid)) {
          throw new Error("RUNTIME_LAUNCH_CLAIM_INVALID");
        }
        if (activeLaunch === retained) activeLaunch = undefined;
        child.unref();
        return claim;
      }
      if (now() >= deadline) throw new Error("RUNTIME_START_TIMEOUT");
      await sleep(Math.min(pollIntervalMs, Math.max(1, deadline - now())));
    }
  };
  const requestStop = options.requestStop ?? (async (descriptor, signal) => {
    const response = await fetcher(`http://127.0.0.1:${descriptor.port}/api/v1/control/stop`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${descriptor.controlCredential}`,
        "content-type": "application/json",
        "x-taskboard-instance": descriptor.instanceId
      },
      body: JSON.stringify({
        controlCredential: descriptor.controlCredential,
        instanceId: descriptor.instanceId
      }),
      signal
    });
    if (!response.ok) throw new Error("RUNTIME_STOP_FAILED");
  });
  const removeDescriptorIfMatching = options.removeDescriptorIfMatching
    ?? ((instanceId) => removeRuntime(options.paths, instanceId, platform, filesystem));

  const resolved: ResolvedRuntimeOptions = {
    paths: options.paths,
    platform,
    startupTimeoutMs,
    stopTimeoutMs,
    pollIntervalMs,
    now,
    sleep,
    filesystem,
    readDescriptor,
    processExists,
    healthCheck,
    acquireLock,
    removeStaleDescriptor,
    createLaunchAttempt,
    listLaunchAttempts,
    revokeLaunchAttempt,
    cleanupRetainedLaunch,
    readLaunchClaim,
    readLaunchLease,
    removeLaunchClaim,
    getProcessIdentity,
    spawnServer,
    waitForReady: async () => { throw new Error("RUNTIME_WAIT_NOT_INITIALIZED"); },
    terminateProcess,
    requestStop,
    removeDescriptorIfMatching
  };
  resolved.waitForReady = options.waitForReady
    ? (deadline) => options.waitForReady!(deadline)
    : (deadline) => waitForHealthyDescriptor(resolved, deadline);
  return resolved;
}

async function verifyResolvedRuntime(
  descriptor: RuntimeDescriptor,
  options: ResolvedRuntimeOptions,
  deadline: number,
  timeoutCode: "RUNTIME_START_TIMEOUT" | "RUNTIME_STOP_TIMEOUT"
): Promise<boolean> {
  if (!isRuntimeDescriptor(descriptor)) return false;
  try {
    const exists = await runBeforeDeadline(
      (signal) => options.processExists(descriptor.pid, signal),
      deadline,
      options.now,
      timeoutCode
    );
    if (!exists) return false;
    const health = await runBeforeDeadline(
      (signal) => options.healthCheck(descriptor, signal),
      deadline,
      options.now,
      timeoutCode
    );
    return health?.instanceId === descriptor.instanceId;
  } catch (error) {
    if (error instanceof Error && error.message === timeoutCode) throw error;
    if (error instanceof RuntimeProcessProbeError) throw error.probeCause;
    if (isAbortError(error)) throw error;
    return false;
  }
}

export async function verifyRuntime(
  descriptor: RuntimeDescriptor,
  options: RuntimeControllerOptions
): Promise<boolean> {
  const resolved = resolveRuntimeOptions(options);
  return verifyResolvedRuntime(
    descriptor,
    resolved,
    resolved.now() + resolved.startupTimeoutMs,
    "RUNTIME_START_TIMEOUT"
  );
}

async function reconcileLaunchAttempt(
  attempt: RuntimeLaunchAttempt,
  healthyDescriptor: RuntimeDescriptor | null,
  options: ResolvedRuntimeOptions,
  alreadyRevoked = false,
  cleanupDeadline = options.now() + options.stopTimeoutMs,
  knownClaim?: OwnedProcessClaim,
): Promise<void> {
  assertLaunchAttempt(attempt, options.paths, options.platform);
  let legacyClaim: OwnedProcessClaim | null | undefined;
  let legacyReadError: unknown;
  if (attempt.legacyClaimPath) {
    try {
      legacyClaim = await runBeforeDeadline(
        () => readLegacyRuntimeLaunchClaim(
          attempt,
          options.paths,
          options.platform,
          options.filesystem,
        ),
        cleanupDeadline,
        options.now,
        "RUNTIME_START_CLEANUP_TIMEOUT",
      );
    } catch (error) {
      legacyReadError = error;
    }
  }
  if (!alreadyRevoked) await options.revokeLaunchAttempt(attempt, cleanupDeadline);

  if (legacyReadError !== undefined) {
    try {
      await runBeforeDeadline(
        () => options.removeLaunchClaim(attempt),
        cleanupDeadline,
        options.now,
        "RUNTIME_START_CLEANUP_TIMEOUT",
      );
    } catch (removalError) {
      throw new AggregateError(
        [legacyReadError, removalError],
        "Legacy runtime launch claim was invalid and could not be removed.",
      );
    }
    throw legacyReadError;
  }

  let claim: OwnedProcessClaim | null;
  let ownedClaim: OwnedProcessClaim | null = null;
  let validatedKnownClaim: OwnedProcessClaim | null = null;
  let leased: boolean;
  try {
    leased = attempt.legacyClaimPath ? false : await runBeforeDeadline(
      () => options.readLaunchLease(attempt),
      cleanupDeadline,
      options.now,
      "RUNTIME_START_CLEANUP_TIMEOUT",
    );
    claim = legacyClaim ?? await runBeforeDeadline(
      () => options.readLaunchClaim(attempt),
      cleanupDeadline,
      options.now,
      "RUNTIME_START_CLEANUP_TIMEOUT",
    );
    if (claim) ownedClaim = validateOwnedProcessClaim(claim, attempt, options.platform);
    if (knownClaim) {
      validatedKnownClaim = validateOwnedProcessClaim(knownClaim, attempt, options.platform);
      if (ownedClaim && (
        ownedClaim.pid !== validatedKnownClaim.pid
        || ownedClaim.creationIdentity !== validatedKnownClaim.creationIdentity
        || ownedClaim.createdAt !== validatedKnownClaim.createdAt
      )) {
        throw new Error("RUNTIME_LAUNCH_CLAIM_INVALID");
      }
      ownedClaim ??= validatedKnownClaim;
    }
  } catch (artifactError) {
    try {
      await runBeforeDeadline(
        () => options.removeLaunchClaim(attempt),
        cleanupDeadline,
        options.now,
        "RUNTIME_START_CLEANUP_TIMEOUT",
      );
    } catch (removalError) {
      throw new AggregateError(
        [artifactError, removalError],
        "Persisted runtime launch artifacts were unsafe and could not be removed.",
      );
    }
    throw artifactError;
  }

  if (!ownedClaim) {
    await runBeforeDeadline(
      () => options.removeLaunchClaim(attempt),
      cleanupDeadline,
      options.now,
      "RUNTIME_START_CLEANUP_TIMEOUT",
    );
    return;
  }
  const hasDurableOwnership = leased
    || attempt.legacyClaimPath !== undefined
    || validatedKnownClaim !== null;
  if (healthyDescriptor?.pid !== ownedClaim.pid && hasDurableOwnership) {
    await cleanupSpawnedServer(ownedClaim, options, cleanupDeadline);
  } else if (!leased) {
    // A verified instance is stronger evidence than a missing lease artifact. Reuse
    // it, but clear the incomplete launch transaction before releasing the lock.
  }
  await runBeforeDeadline(
    () => options.removeLaunchClaim(attempt),
    cleanupDeadline,
    options.now,
    "RUNTIME_START_CLEANUP_TIMEOUT",
  );
}

async function reconcilePersistedLaunchAttempts(
  healthyDescriptor: RuntimeDescriptor | null,
  options: ResolvedRuntimeOptions,
): Promise<void> {
  const cleanupDeadline = options.now() + options.stopTimeoutMs;
  const attempts = await runBeforeDeadline(
    () => options.listLaunchAttempts(),
    cleanupDeadline,
    options.now,
    "RUNTIME_START_CLEANUP_TIMEOUT",
  );
  for (const attempt of attempts) {
    await reconcileLaunchAttempt(attempt, healthyDescriptor, options, false, cleanupDeadline);
  }
}

async function cleanupSpawnedServer(
  claim: OwnedProcessClaim,
  options: ResolvedRuntimeOptions,
  deadline = options.now() + options.stopTimeoutMs,
): Promise<void> {
  let terminationError: unknown;
  try {
    const identity = await runBeforeDeadline(
      (signal) => options.getProcessIdentity(claim.pid, signal),
      deadline,
      options.now,
      "RUNTIME_START_CLEANUP_TIMEOUT",
    );
    if (identity === claim.creationIdentity) {
      await runBeforeDeadline(
        (signal) => options.terminateProcess(claim, signal),
        deadline,
        options.now,
        "RUNTIME_START_CLEANUP_TIMEOUT",
      );
    }
  } catch (error) {
    terminationError = error;
  }

  let absenceError: unknown;
  let absent = false;
  let reused = false;
  try {
    while (true) {
      const identity = await runBeforeDeadline(
        (signal) => options.getProcessIdentity(claim.pid, signal),
        deadline,
        options.now,
        "RUNTIME_START_CLEANUP_TIMEOUT",
      );
      if (identity === null) {
        absent = true;
        break;
      }
      if (identity !== claim.creationIdentity) {
        reused = true;
        break;
      }
      await runBeforeDeadline(
        () => options.sleep(Math.min(
          options.pollIntervalMs,
          Math.max(1, deadline - options.now()),
        )),
        deadline,
        options.now,
        "RUNTIME_START_CLEANUP_TIMEOUT",
      );
    }
  } catch (error) {
    absenceError = error;
  }

  let descriptorError: unknown;
  if (absent) {
    try {
      const descriptor = await runBeforeDeadline(
        () => options.readDescriptor(),
        deadline,
        options.now,
        "RUNTIME_START_CLEANUP_TIMEOUT",
      );
      if (descriptor?.pid === claim.pid) {
        await runBeforeDeadline(
          () => options.removeDescriptorIfMatching(descriptor.instanceId),
          deadline,
          options.now,
          "RUNTIME_START_CLEANUP_TIMEOUT",
        );
      }
    } catch (error) {
      descriptorError = error;
    }
  }

  const failures: unknown[] = [];
  if (!absent && !reused && terminationError !== undefined) failures.push(terminationError);
  if (absenceError !== undefined) failures.push(absenceError);
  if (descriptorError !== undefined) failures.push(descriptorError);
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) {
    throw new AggregateError(failures, `Exact cleanup of spawned runtime pid=${claim.pid} failed.`);
  }
}

function errorItems(error: unknown): unknown[] {
  return error instanceof AggregateError ? [...error.errors] : [error];
}

export async function startOrReuseServer(options: RuntimeControllerOptions): Promise<RuntimeResult> {
  const resolved = resolveRuntimeOptions(options);
  const deadline = resolved.now() + resolved.startupTimeoutMs;
  const lock = await resolved.acquireLock(deadline);
  let result: RuntimeResult | undefined;
  let operationError: unknown;
  try {
    const afterLock = await runBeforeDeadline(
      () => resolved.readDescriptor(),
      deadline,
      resolved.now,
      "RUNTIME_START_TIMEOUT"
    );
    const healthyDescriptor = afterLock
      && await verifyResolvedRuntime(afterLock, resolved, deadline, "RUNTIME_START_TIMEOUT")
      ? afterLock
      : null;
    await reconcilePersistedLaunchAttempts(healthyDescriptor, resolved);
    if (healthyDescriptor) {
      result = { status: "reused", descriptor: healthyDescriptor };
    } else {
      await resolved.removeStaleDescriptor();
      const attempt = await resolved.createLaunchAttempt();
      assertLaunchAttempt(attempt, resolved.paths, resolved.platform);
      let claim: OwnedProcessClaim | undefined;
      let startupError: unknown;
      try {
        claim = validateOwnedProcessClaim(
          await runBeforeDeadline(
            (signal) => resolved.spawnServer(attempt, deadline, signal),
            deadline,
            resolved.now,
            "RUNTIME_START_TIMEOUT",
          ),
          attempt,
          resolved.platform,
        );
        const descriptor = await resolved.waitForReady(deadline);
        if (descriptor.pid !== claim.pid) {
          throw new RuntimePidMismatchError(claim.pid, descriptor.pid);
        }
        result = { status: "started", descriptor };
      } catch (error) {
        startupError = error;
      }
      if (startupError !== undefined) {
        const failures = errorItems(startupError);
        const initialCleanupDeadline = resolved.now() + resolved.stopTimeoutMs;
        let revoked = false;
        try {
          await resolved.revokeLaunchAttempt(attempt, initialCleanupDeadline);
          revoked = true;
        } catch (revocationError) {
          failures.push(revocationError);
        }
        try {
          await resolved.cleanupRetainedLaunch(attempt, initialCleanupDeadline);
        } catch (brokerCleanupError) {
          failures.push(brokerCleanupError);
        }

        const reconciliationDeadline = resolved.now() + resolved.stopTimeoutMs;
        try {
          await reconcileLaunchAttempt(
            attempt,
            null,
            resolved,
            revoked,
            reconciliationDeadline,
            claim,
          );
        } catch (reconciliationError) {
          failures.push(reconciliationError);
        }

        try {
          await resolved.cleanupRetainedLaunch(
            attempt,
            resolved.now() + resolved.stopTimeoutMs,
          );
        } catch (brokerRetryError) {
          failures.push(brokerRetryError);
        }
        if (failures.length === 1) throw failures[0];
        throw new AggregateError(failures, "Standalone runtime startup and ownership cleanup failed.");
      }
      if (!claim) throw new Error("RUNTIME_LAUNCH_CLAIM_MISSING");
      try {
        await resolved.removeLaunchClaim(attempt);
      } catch (claimRemovalError) {
        const failures: unknown[] = [claimRemovalError];
        try {
          await cleanupSpawnedServer(claim, resolved);
        } catch (cleanupError) {
          failures.push(cleanupError);
        }
        throw failures.length === 1
          ? failures[0]
          : new AggregateError(failures, "Runtime launch claim removal and exact process cleanup failed.");
      }
    }
  } catch (error) {
    operationError = error;
  }

  let releaseError: unknown;
  try {
    await lock.release();
  } catch (error) {
    releaseError = error;
  }
  if (operationError !== undefined && releaseError !== undefined) {
    throw new AggregateError(
      [...errorItems(operationError), releaseError],
      "Standalone runtime operation and startup-lock release both failed.",
    );
  }
  if (operationError !== undefined) throw operationError;
  if (releaseError !== undefined) throw releaseError;
  if (!result) throw new Error("RUNTIME_START_RESULT_MISSING");
  return result;
}

export async function stopRuntime(options: RuntimeControllerOptions): Promise<void> {
  const resolved = resolveRuntimeOptions(options);
  const deadline = resolved.now() + resolved.stopTimeoutMs;
  const lock = await resolved.acquireLock(deadline);
  try {
    const descriptor = await runBeforeDeadline(
      () => resolved.readDescriptor(),
      deadline,
      resolved.now,
      "RUNTIME_STOP_TIMEOUT"
    );
    if (!descriptor) return;
    if (!await verifyResolvedRuntime(descriptor, resolved, deadline, "RUNTIME_STOP_TIMEOUT")) {
      await resolved.removeDescriptorIfMatching(descriptor.instanceId);
      return;
    }

    await runBeforeDeadline(
      (signal) => resolved.requestStop(descriptor, signal),
      deadline,
      resolved.now,
      "RUNTIME_STOP_TIMEOUT"
    );
    while (true) {
      let health: RuntimeHealth | null = null;
      try {
        health = await runBeforeDeadline(
          (signal) => resolved.healthCheck(descriptor, signal),
          deadline,
          resolved.now,
          "RUNTIME_STOP_TIMEOUT"
        );
      } catch (error) {
        if (error instanceof Error && error.message === "RUNTIME_STOP_TIMEOUT") throw error;
        health = null;
      }
      if (!health || health.instanceId !== descriptor.instanceId) break;
      if (resolved.now() >= deadline) throw new Error("RUNTIME_STOP_TIMEOUT");
      await resolved.sleep(Math.min(resolved.pollIntervalMs, Math.max(1, deadline - resolved.now())));
    }
    await resolved.removeDescriptorIfMatching(descriptor.instanceId);
  } finally {
    await lock.release();
  }
}
