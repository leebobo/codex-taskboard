import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, rm, stat } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { AuditRepository, AttachmentRepository, TaskRepository, type DatabaseHandle } from "../../db/src/index.js";
import { createAuditEvent } from "../../domain/src/index.js";
import type { OperationContext } from "./context.js";

export interface AttachmentServiceOptions { attachmentRoot: string; chooseFile(): Promise<string | null> }

export class TaskboardAttachmentService {
  private readonly attachments: AttachmentRepository;
  private readonly tasks: TaskRepository;
  private readonly audit: AuditRepository;
  constructor(private readonly database: DatabaseHandle, private readonly options: AttachmentServiceOptions) {
    this.attachments = new AttachmentRepository(database); this.tasks = new TaskRepository(database); this.audit = new AuditRepository(database);
  }

  async add(taskId: string, context: OperationContext = browserContext) {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error("TASK_NOT_FOUND");
    const selected = await this.options.chooseFile();
    if (!selected) return { cancelled: true as const };
    const info = await stat(selected);
    if (!info.isFile()) throw new Error("ATTACHMENT_FILE_REQUIRED");
    if (info.size > 50 * 1024 * 1024) throw new Error("ATTACHMENT_TOO_LARGE");
    const id = randomUUID();
    const managedPath = `${id}${extname(basename(selected)).slice(0, 16)}`;
    await mkdir(this.options.attachmentRoot, { recursive: true });
    const destination = join(this.options.attachmentRoot, managedPath);
    await copyFile(selected, destination);
    try {
      const checksum = createHash("sha256").update(await readFile(destination)).digest("hex");
      const attachment = this.attachments.create({ id, taskId, name: basename(selected), managedPath, mimeType: "application/octet-stream", size: info.size, checksum, createdAt: new Date().toISOString() });
      const correlationId = randomUUID();
      this.audit.append(createAuditEvent({ id: randomUUID(), entityType: "task", entityId: taskId, operation: "attachment.added", actor: context.actor, source: context.source, previous: null, next: { attachmentId: id, name: attachment.name, size: attachment.size, checksum }, correlationId }));
      return { attachment };
    } catch (error) {
      await rm(destination, { force: true });
      throw error;
    }
  }
}

const browserContext: OperationContext = { actor: "user", source: "browser" };
