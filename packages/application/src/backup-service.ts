import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";

import { databaseToBackupData, exportDatabaseBackup, importDatabaseBackup, readBackup } from "../../backup/src/index.js";
import { AuditRepository, type DatabaseHandle } from "../../db/src/index.js";
import { createAuditEvent } from "../../domain/src/index.js";
import type { FileDialogKind } from "../../platform/src/index.js";
import type { OperationContext } from "./context.js";

interface PendingImport { path: string; token: string; expiresAt: number; context: OperationContext }
export interface BackupServiceOptions { attachmentRoot: string; chooseFile(kind: FileDialogKind): Promise<string | null> }

export class TaskboardBackupService {
  private readonly pending = new Map<string, PendingImport>();
  private readonly audit: AuditRepository;
  constructor(private readonly database: DatabaseHandle, private readonly options: BackupServiceOptions) {
    this.audit = new AuditRepository(database);
  }

  async exportBackup(context: OperationContext): Promise<{ fileName: string } | { cancelled: true }> {
    const destination = await this.options.chooseFile("save_zip");
    if (!destination) return { cancelled: true };
    await writeFile(destination, await exportDatabaseBackup({ database: this.database, attachmentRoot: this.options.attachmentRoot }));
    const fileName = basename(destination);
    this.audit.append(createAuditEvent({ id: randomUUID(), entityType: "backup", entityId: fileName, operation: "backup.exported", actor: context.actor, source: context.source, previous: null, next: { fileName }, correlationId: randomUUID() }));
    return { fileName };
  }

  async prepareImport(context: OperationContext): Promise<{ selectionId: string; confirmationToken: string; fileName: string; summary: Record<string, number> } | { cancelled: true }> {
    const archivePath = await this.options.chooseFile("open_zip");
    if (!archivePath) return { cancelled: true };
    const parsed = await readBackup(await readFile(archivePath));
    const selectionId = crypto.randomUUID();
    const confirmationToken = `MERGE ${parsed.manifest.createdAt.slice(0, 10)}`;
    this.pending.set(selectionId, { path: archivePath, token: confirmationToken, expiresAt: Date.now() + 10 * 60 * 1000, context });
    return {
      selectionId, confirmationToken, fileName: basename(archivePath),
      summary: Object.fromEntries(Object.entries(parsed.data).map(([name, values]) => [name, values.length]))
    };
  }

  async confirmImport(input: { selectionId: string; confirmationToken: string }, context: OperationContext): Promise<{ added: number; skipped: number; conflictCopies: number; remappedRelationships: number; attachmentFailures: string[] }> {
    const selected = this.pending.get(input.selectionId);
    if (!selected || selected.expiresAt < Date.now()) { this.pending.delete(input.selectionId); throw new Error("BACKUP_SELECTION_INVALID"); }
    if (input.confirmationToken !== selected.token) throw new Error("BACKUP_CONFIRMATION_INVALID");
    this.pending.delete(input.selectionId);
    const result = await importDatabaseBackup({ database: this.database, attachmentRoot: this.options.attachmentRoot, archive: await readFile(selected.path), createId: (kind, originalId) => `${kind}-${crypto.randomUUID()}-${originalId.slice(-8)}` });
    const summary = {
      added: Object.values(result.report.added).reduce((sum, count) => sum + count, 0),
      skipped: Object.values(result.report.skipped).reduce((sum, count) => sum + count, 0),
      conflictCopies: result.report.conflictCopies.projects + result.report.conflictCopies.tasks,
      remappedRelationships: result.report.remappedRelationships,
      attachmentFailures: result.report.attachmentFailures
    };
    this.audit.appendOnce(createAuditEvent({ id: randomUUID(), entityType: "backup", entityId: input.selectionId, operation: "backup.imported", actor: context.actor, source: context.source, previous: null, next: { ...summary, preparedSource: selected.context.source }, correlationId: randomUUID(), idempotencyKey: `backup-import:${input.selectionId}` }));
    return summary;
  }

  diagnostics() { return { entities: Object.fromEntries(Object.entries(databaseToBackupData(this.database)).map(([key, value]) => [key, value.length])) }; }
}
