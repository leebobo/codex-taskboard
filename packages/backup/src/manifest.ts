import { createHash } from "node:crypto";

export interface BackupManifest {
  format: "codex-taskboard-backup";
  formatVersion: 1;
  pluginVersion: string;
  createdAt: string;
  checksums: Record<string, string>;
}

export function sha256(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export function createManifest(
  checksums: Record<string, string>,
  createdAt = new Date().toISOString()
): BackupManifest {
  return {
    format: "codex-taskboard-backup",
    formatVersion: 1,
    pluginVersion: "0.1.0",
    createdAt,
    checksums
  };
}

export function assertManifest(value: unknown): asserts value is BackupManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("BACKUP_MANIFEST_INVALID");
  const manifest = value as Partial<BackupManifest>;
  if (manifest.format !== "codex-taskboard-backup") throw new Error("BACKUP_FORMAT_INVALID");
  if (manifest.formatVersion !== 1) throw new Error("BACKUP_VERSION_UNSUPPORTED");
  if (!manifest.checksums || typeof manifest.checksums !== "object") throw new Error("BACKUP_CHECKSUMS_INVALID");
}
