import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import {
  readRuntime,
  verifyRuntime,
  type RuntimeDescriptor,
} from "../packages/local-app/src/runtime.js";
import {
  getDataPaths,
  runDirect,
  type CommandResult,
  type DataPaths,
  type DirectCommand,
} from "../packages/platform/src/index.js";

export interface DiagnoseTaskboardOptions {
  platform?: NodeJS.Platform;
  paths?: DataPaths;
  pluginRoot?: string;
  readRuntime?: () => Promise<RuntimeDescriptor | null>;
  verifyRuntime?: (descriptor: RuntimeDescriptor) => Promise<boolean>;
  runGit?: (command: DirectCommand) => Promise<CommandResult>;
}

export async function diagnoseTaskboard(options: DiagnoseTaskboardOptions = {}) {
  const platform = options.platform ?? process.platform;
  const paths = options.paths ?? getDataPaths(platform);
  const pluginRoot = options.pluginRoot ?? process.cwd();
  let databaseHealthy = false;
  let databaseIntegrity: "ok" | "failed" | "missing" = "missing";
  const databasePresent = await access(paths.database, constants.F_OK).then(() => true, () => false);
  if (databasePresent) try {
    const database = new DatabaseSync(paths.database, { readOnly: true });
    try {
      const check = database.prepare("PRAGMA integrity_check").get() as Record<string, unknown>;
      databaseHealthy = Object.values(check).some((value) => value === "ok");
      databaseIntegrity = databaseHealthy ? "ok" : "failed";
    } finally {
      database.close();
    }
  } catch {
    databaseHealthy = false;
    databaseIntegrity = "failed";
  }
  const git = await (options.runGit ?? runDirect)({ command: "git", args: ["--version"], shell: false }).catch(() => null);
  const storageWritable = await access(paths.root, constants.W_OK).then(() => true, () => false);
  const descriptor = await (options.readRuntime ?? (() => readRuntime(paths, platform)))().catch(() => null);
  const runtimeVerified = descriptor
    ? await (options.verifyRuntime ?? ((runtime) => verifyRuntime(runtime, { paths, platform })))(descriptor).catch(() => false)
    : false;
  const standaloneUiPresent = await access(resolve(pluginRoot, "dist", "ui", "index.html"), constants.F_OK)
    .then(() => true, () => false);
  return {
    pluginVersion: "0.1.0",
    platform,
    storageWritable,
    databaseHealthy,
    databaseIntegrity,
    gitAvailable: git?.exitCode === 0,
    gitVersion: git?.stdout.trim() || null,
    runtimeDescriptorPresent: descriptor !== null,
    runtimeVerified,
    runtimeStatus: !descriptor ? "not-running" : runtimeVerified ? "healthy" : "stale",
    loopbackAddress: descriptor && runtimeVerified ? `http://127.0.0.1:${descriptor.port}` : null,
    standaloneUiPresent,
  };
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) process.stdout.write(`${JSON.stringify(await diagnoseTaskboard(), null, 2)}\n`);
