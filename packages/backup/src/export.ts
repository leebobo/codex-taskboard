import JSZip from "jszip";

import { assertManifest, createManifest, sha256, type BackupManifest } from "./manifest.js";
import type { BackupData } from "./types.js";

const DATA_ENTRY = "data/taskboard.json";
const MANIFEST_ENTRY = "manifest.json";

function safeAttachmentName(id: string): string {
  if (!/^[a-zA-Z0-9._-]+$/.test(id)) throw new Error("BACKUP_ATTACHMENT_ID_UNSAFE");
  return `attachments/${id}.bin`;
}

export interface ExportBackupInput {
  data: BackupData;
  attachmentFiles: Map<string, Uint8Array>;
  createdAt?: string;
}

export async function exportBackup(input: ExportBackupInput): Promise<Uint8Array> {
  const zip = new JSZip();
  const dataText = JSON.stringify(input.data);
  const checksums: Record<string, string> = { [DATA_ENTRY]: sha256(dataText) };
  zip.file(DATA_ENTRY, dataText);
  for (const attachment of input.data.attachments) {
    const bytes = input.attachmentFiles.get(attachment.id);
    if (!bytes) throw new Error(`BACKUP_ATTACHMENT_MISSING: ${attachment.id}`);
    const entry = safeAttachmentName(attachment.id);
    checksums[entry] = sha256(bytes);
    zip.file(entry, bytes);
  }
  zip.file(MANIFEST_ENTRY, JSON.stringify(createManifest(checksums, input.createdAt)));
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

export interface ReadBackupResult {
  manifest: BackupManifest;
  data: BackupData;
  attachments: Map<string, Uint8Array>;
  entryNames: string[];
}

export async function readBackup(archive: Uint8Array): Promise<ReadBackupResult> {
  const zip = await JSZip.loadAsync(archive, { checkCRC32: true });
  const entryNames = Object.keys(zip.files);
  if (entryNames.some((name) => name.startsWith("/") || name.includes("../") || name.includes("\\"))) {
    throw new Error("BACKUP_ENTRY_PATH_UNSAFE");
  }
  const manifestEntry = zip.file(MANIFEST_ENTRY);
  const dataEntry = zip.file(DATA_ENTRY);
  if (!manifestEntry || !dataEntry) throw new Error("BACKUP_REQUIRED_ENTRY_MISSING");
  const manifestValue: unknown = JSON.parse(await manifestEntry.async("text"));
  assertManifest(manifestValue);
  const manifest = manifestValue;
  for (const [name, expected] of Object.entries(manifest.checksums)) {
    const entry = zip.file(name);
    if (!entry) throw new Error(`BACKUP_CHECKSUM_ENTRY_MISSING: ${name}`);
    const bytes = await entry.async("uint8array");
    if (sha256(bytes) !== expected) throw new Error(`BACKUP_CHECKSUM_MISMATCH: ${name}`);
  }
  const data = JSON.parse(await dataEntry.async("text")) as BackupData;
  const attachments = new Map<string, Uint8Array>();
  for (const attachment of data.attachments) {
    const entry = zip.file(safeAttachmentName(attachment.id));
    if (!entry) throw new Error(`BACKUP_ATTACHMENT_MISSING: ${attachment.id}`);
    attachments.set(attachment.id, await entry.async("uint8array"));
  }
  return { manifest, data, attachments, entryNames };
}
