import { mkdir } from "node:fs/promises";
import { posix, win32 } from "node:path";

export type SupportedPlatform = "win32" | "darwin";

export interface DataPaths {
  root: string;
  database: string;
  attachments: string;
  backups: string;
  logs: string;
  diagnostics: string;
  staging: string;
  sessionContext: string;
  runtime: string;
  runtimeLock: string;
}

export function assertSupportedPlatform(platform: NodeJS.Platform): asserts platform is SupportedPlatform {
  if (platform !== "win32" && platform !== "darwin") {
    throw new Error("PLATFORM_UNSUPPORTED");
  }
}

export function getDataPaths(
  platform: NodeJS.Platform,
  env: Record<string, string | undefined> = process.env
): DataPaths {
  assertSupportedPlatform(platform);
  const path = platform === "win32" ? win32 : posix;
  let root = env.PLUGIN_DATA;
  if (!root && platform === "win32") {
    if (!env.LOCALAPPDATA) throw new Error("LOCALAPPDATA_REQUIRED");
    root = path.resolve(env.LOCALAPPDATA, "Codex Taskboard");
  }
  if (!root && platform === "darwin") {
    if (!env.HOME) throw new Error("HOME_REQUIRED");
    root = path.resolve(env.HOME, "Library", "Application Support", "Codex Taskboard");
  }
  if (!root) throw new Error("DATA_ROOT_REQUIRED");
  root = path.resolve(root);
  return {
    root,
    database: path.resolve(root, "taskboard.sqlite3"),
    attachments: path.resolve(root, "attachments"),
    backups: path.resolve(root, "backups"),
    logs: path.resolve(root, "logs"),
    diagnostics: path.resolve(root, "diagnostics"),
    staging: path.resolve(root, "staging"),
    sessionContext: path.resolve(root, "session-context"),
    runtime: path.resolve(root, "runtime.json"),
    runtimeLock: path.resolve(root, "runtime.lock")
  };
}

export async function ensureDataDirectories(paths: DataPaths): Promise<void> {
  await Promise.all([
    paths.root,
    paths.attachments,
    paths.backups,
    paths.logs,
    paths.diagnostics,
    paths.staging,
    paths.sessionContext
  ].map((path) => mkdir(path, { recursive: true })));
}
