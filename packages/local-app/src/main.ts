import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { TaskboardApplication } from "../../application/src/index.js";
import { openDatabase } from "../../db/src/index.js";
import {
  ensureDataDirectories,
  getDataPaths,
  showFileDialog,
  type DataPaths,
  type FileDialogKind,
} from "../../platform/src/index.js";
import { SafeLogger } from "./logger.js";
import {
  acquireRuntimeLaunchLease,
  removeRuntime,
  writeRuntime,
  type AcquireRuntimeLaunchLeaseOptions,
  type RuntimeDescriptor,
} from "./runtime.js";
import { createTaskboardHttpServer, type TaskboardHttpServer } from "./server.js";

export interface StartTaskboardLocalAppOptions {
  paths?: DataPaths;
  platform?: NodeJS.Platform;
  uiHtml?: string;
  uiPath?: string;
  chooseFile?: (kind: FileDialogKind) => Promise<string | null>;
  installSignalHandlers?: boolean;
  idleTimeoutMs?: number;
  idleCheckIntervalMs?: number;
  now?: () => number;
}

export interface RunningTaskboardLocalApp {
  descriptor: RuntimeDescriptor;
  server: TaskboardHttpServer;
  close(): Promise<void>;
}

export type RunTaskboardLocalAppEntryOptions = StartTaskboardLocalAppOptions & {
  env?: NodeJS.ProcessEnv;
  acquireLaunchLease?: (
    options: AcquireRuntimeLaunchLeaseOptions,
  ) => Promise<unknown>;
  startApplication?: (
    options: StartTaskboardLocalAppOptions,
  ) => Promise<RunningTaskboardLocalApp>;
};

function defaultUiPath(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "ui", "index.html");
}

export async function startTaskboardLocalApp(
  options: StartTaskboardLocalAppOptions = {},
): Promise<RunningTaskboardLocalApp> {
  const platform = options.platform ?? process.platform;
  const paths = options.paths ?? getDataPaths(platform);
  await ensureDataDirectories(paths);
  const uiHtml = options.uiHtml ?? await readFile(options.uiPath ?? process.env.TASKBOARD_UI_PATH ?? defaultUiPath(), "utf8");
  const chooseFile = options.chooseFile ?? ((kind: FileDialogKind) => showFileDialog(platform, kind));
  const database = openDatabase({ databasePath: paths.database });
  const application = new TaskboardApplication({
    database,
    storagePath: paths.database,
    attachmentRoot: paths.attachments,
    chooseFile,
  });
  const logger = new SafeLogger({ directory: paths.logs });
  const runtimeBase = {
    pid: process.pid,
    instanceId: randomUUID(),
    controlCredential: randomBytes(32).toString("base64url"),
    startedAt: new Date().toISOString(),
  };

  let descriptor: RuntimeDescriptor | undefined;
  let databaseClosed = false;
  let signalHandler: (() => void) | undefined;
  const server = createTaskboardHttpServer({
    application,
    runtime: runtimeBase,
    uiHtml,
    chooseFile,
    logger,
    idleTimeoutMs: options.idleTimeoutMs,
    idleCheckIntervalMs: options.idleCheckIntervalMs,
    now: options.now,
    onClose: async () => {
      if (signalHandler) {
        process.off("SIGINT", signalHandler);
        process.off("SIGTERM", signalHandler);
        signalHandler = undefined;
      }
      try {
        if (!databaseClosed) {
          databaseClosed = true;
          try {
            database.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
          } finally {
            database.close();
          }
        }
      } finally {
        if (descriptor) await removeRuntime(paths, descriptor.instanceId, platform);
      }
    },
  });

  try {
    descriptor = await server.listen({ host: "127.0.0.1", port: 0 });
    await writeRuntime(paths, descriptor, platform);
    if (options.installSignalHandlers !== false) {
      signalHandler = () => { void server.close(); };
      process.once("SIGINT", signalHandler);
      process.once("SIGTERM", signalHandler);
    }
    return { descriptor, server, close: () => server.close() };
  } catch (error) {
    await server.close().catch(() => undefined);
    throw error;
  }
}

export async function runTaskboardLocalAppEntry(
  options: RunTaskboardLocalAppEntryOptions = {},
): Promise<RunningTaskboardLocalApp> {
  const {
    env = process.env,
    acquireLaunchLease = acquireRuntimeLaunchLease,
    startApplication = startTaskboardLocalApp,
    ...startOptions
  } = options;
  const platform = startOptions.platform ?? process.platform;
  const paths = startOptions.paths ?? getDataPaths(platform);
  const attemptId = env.TASKBOARD_LAUNCH_ATTEMPT_ID;
  if (attemptId) {
    const deadlineValue = Number(env.TASKBOARD_LAUNCH_DEADLINE_MS);
    await acquireLaunchLease({
      paths,
      platform,
      attemptId,
      useBrokerClaim: env.TASKBOARD_LAUNCH_BROKER_CLAIM === "1",
      deadline: Number.isFinite(deadlineValue) && deadlineValue > 0 ? deadlineValue : undefined,
    });
  }
  return startApplication({ ...startOptions, paths, platform });
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  runTaskboardLocalAppEntry().catch((error: unknown) => {
    process.stderr.write(`Codex Taskboard server failed to start: ${error instanceof Error ? error.message : "unknown error"}\n`);
    process.exitCode = 1;
  });
}
