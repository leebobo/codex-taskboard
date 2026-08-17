import type { Attachment } from "../../../domain/src/index.js";
import type { DatabaseHandle } from "../database.js";

export class AttachmentRepository {
  constructor(private readonly database: DatabaseHandle) {}

  create(input: Omit<Attachment, "version">): Attachment {
    this.database.db.prepare(`
      INSERT INTO attachments(
        id, task_id, name, managed_path, mime_type, size, checksum, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      input.id,
      input.taskId,
      input.name,
      input.managedPath,
      input.mimeType,
      input.size,
      input.checksum,
      input.createdAt
    );
    return { ...input, version: 1 };
  }

  listByTask(taskId: string): Attachment[] {
    return (this.database.db.prepare(
      "SELECT * FROM attachments WHERE task_id = ? ORDER BY created_at, id"
    ).all(taskId) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id), taskId: String(row.task_id), name: String(row.name), managedPath: String(row.managed_path),
      mimeType: String(row.mime_type), size: Number(row.size), checksum: String(row.checksum),
      createdAt: String(row.created_at), version: Number(row.version)
    }));
  }
}
