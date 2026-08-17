import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";

import type { DatabaseHandle } from "../../db/src/index.js";
import { refreshTaskSearch } from "../../db/src/search-index.js";
import { exportBackup, readBackup } from "./export.js";
import { importIncremental } from "./import.js";
import type { BackupData, BackupTask, ImportReport } from "./types.js";

const rows = (database: DatabaseHandle, sql: string) => database.db.prepare(sql).all() as Array<Record<string, unknown>>;
const json = <T>(value: unknown): T => JSON.parse(String(value)) as T;

export function databaseToBackupData(database: DatabaseHandle): BackupData {
  return {
    projects: rows(database, "SELECT * FROM projects").map((row) => ({ id: String(row.id), name: String(row.name), path: String(row.path), type: row.type as "git" | "directory", defaultBranch: row.default_branch === null ? null : String(row.default_branch), worktreeBasePath: row.worktree_base_path === null ? null : String(row.worktree_base_path), archived: Boolean(row.archived), createdAt: String(row.created_at), updatedAt: String(row.updated_at), version: Number(row.version) })),
    columns: rows(database, "SELECT * FROM columns").map((row) => ({ id: String(row.id), projectId: String(row.project_id), name: String(row.name), semanticType: row.semantic_type as any, order: Number(row.position), hidden: Boolean(row.hidden), colorToken: String(row.color_token), wipLimit: row.wip_limit === null ? null : Number(row.wip_limit), version: Number(row.version) })),
    tasks: rows(database, "SELECT * FROM tasks").map((row) => ({ id: String(row.id), key: String(row.task_key), projectId: String(row.project_id), columnId: String(row.column_id), visualColumnId: String(row.visual_column_id), order: Number(row.task_position), parentTaskId: row.parent_task_id === null ? null : String(row.parent_task_id), sourceTaskId: row.source_task_id === null ? null : String(row.source_task_id), title: String(row.title), description: String(row.description), acceptanceCriteria: json(row.acceptance_criteria_json), lifecycleState: row.lifecycle_state as any, priority: row.priority as any, labels: json(row.labels_json), assignee: row.assignee === null ? null : String(row.assignee), dueDate: row.due_date === null ? null : String(row.due_date), dependencies: json(row.dependencies_json), blockedBy: json(row.blocked_by_json), executionMode: row.execution_mode as any, branch: row.branch === null ? null : String(row.branch), worktreePath: row.worktree_path === null ? null : String(row.worktree_path), unreadKinds: json(row.unread_kinds_json), archived: Boolean(row.archived), deletedAt: row.deleted_at === null ? null : String(row.deleted_at), createdAt: String(row.created_at), updatedAt: String(row.updated_at), completedAt: row.completed_at === null ? null : String(row.completed_at), version: Number(row.version) })),
    comments: rows(database, "SELECT * FROM comments").map((row) => ({ id: String(row.id), taskId: String(row.task_id), author: row.author as any, body: String(row.body), createdAt: String(row.created_at), version: Number(row.version) })),
    attachments: rows(database, "SELECT * FROM attachments").map((row) => ({ id: String(row.id), taskId: String(row.task_id), name: String(row.name), managedPath: String(row.managed_path), mimeType: String(row.mime_type), checksum: String(row.checksum), size: Number(row.size), createdAt: String(row.created_at), version: Number(row.version) })),
    sessions: rows(database, "SELECT * FROM session_associations").map((row) => ({ id: String(row.id), taskId: String(row.task_id), sessionId: String(row.session_id), cwd: String(row.cwd), purpose: String(row.purpose), accessMode: row.access_mode as any, state: String(row.state), summary: String(row.summary), lastReportedAt: String(row.last_reported_at), active: Boolean(row.active), version: Number(row.version) })),
    executionResults: rows(database, "SELECT * FROM execution_results").map((row) => ({ id: String(row.id), taskId: String(row.task_id), sessionId: String(row.session_id), evidence: json(row.evidence_json), createdAt: String(row.created_at), version: Number(row.version) })),
    auditEvents: rows(database, "SELECT * FROM audit_events").map((row) => ({ id: String(row.id), entityType: String(row.entity_type), entityId: String(row.entity_id), operation: String(row.operation), actor: String(row.actor), source: String(row.source), previous: row.previous_json ? json(row.previous_json) : null, next: row.next_json ? json(row.next_json) : null, correlationId: String(row.correlation_id), idempotencyKey: row.idempotency_key === null ? null : String(row.idempotency_key), timestamp: String(row.timestamp) }))
  };
}

export async function exportDatabaseBackup(input: { database: DatabaseHandle; attachmentRoot: string }): Promise<Uint8Array> {
  const data = databaseToBackupData(input.database);
  const attachmentFiles = new Map<string, Uint8Array>();
  for (const attachment of data.attachments) {
    attachmentFiles.set(attachment.id, await readFile(join(input.attachmentRoot, attachment.managedPath ?? `${attachment.id}.bin`)));
  }
  return exportBackup({ data, attachmentFiles });
}

export async function importDatabaseBackup(input: { database: DatabaseHandle; attachmentRoot: string; archive: Uint8Array; createId: (kind: string, originalId: string) => string }): Promise<{ report: ImportReport; data: BackupData }> {
  const parsed = await readBackup(input.archive);
  const local = databaseToBackupData(input.database);
  const merged = await importIncremental({ local, imported: parsed.data, createId: input.createId });
  const stagedRoot = join(input.attachmentRoot, `.import-${crypto.randomUUID()}`);
  await mkdir(stagedRoot, { recursive: true });
  const staged: Array<{ staged: string; final: string }> = [];
  try {
    for (const attachment of merged.data.attachments) {
      if (local.attachments.some((item) => item.id === attachment.id)) continue;
      const sourceId = attachment.sourceAttachmentId ?? attachment.id;
      const bytes = parsed.attachments.get(sourceId);
      if (!bytes) { merged.report.attachmentFailures.push(attachment.name); continue; }
      attachment.managedPath = `${attachment.id}.bin`;
      const stagedPath = join(stagedRoot, basename(attachment.managedPath));
      await writeFile(stagedPath, bytes);
      staged.push({ staged: stagedPath, final: join(input.attachmentRoot, attachment.managedPath) });
    }
    await mkdir(input.attachmentRoot, { recursive: true });
    const createdFiles: string[] = [];
    try {
      for (const file of staged) {
        if (!existsSync(file.final)) { await rename(file.staged, file.final); createdFiles.push(file.final); }
      }
      input.database.transaction(() => replaceDatabaseData(input.database, merged.data));
    } catch (error) {
      await Promise.all(createdFiles.map((path) => rm(path, { force: true })));
      throw error;
    }
    return merged;
  } finally {
    await rm(stagedRoot, { recursive: true, force: true });
  }
}

function replaceDatabaseData(database: DatabaseHandle, data: BackupData): void {
  database.db.exec("DELETE FROM unread_events; DELETE FROM recycle_bin_records; DELETE FROM task_dependencies; DELETE FROM execution_results; DELETE FROM session_associations; DELETE FROM attachments; DELETE FROM comments; DELETE FROM tasks; DELETE FROM columns; DELETE FROM projects; DELETE FROM audit_events; DELETE FROM task_search;");
  for (const p of data.projects) database.db.prepare("INSERT INTO projects(id,name,path,type,default_branch,worktree_base_path,archived,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,?,?)").run(p.id,p.name,p.path,p.type,p.defaultBranch??null,p.worktreeBasePath??null,p.archived?1:0,p.createdAt??new Date().toISOString(),p.updatedAt??new Date().toISOString(),p.version);
  for (const c of data.columns) database.db.prepare("INSERT INTO columns(id,project_id,name,semantic_type,position,hidden,color_token,wip_limit,version) VALUES(?,?,?,?,?,?,?,?,?)").run(c.id,c.projectId,c.name,c.semanticType,c.order,c.hidden?1:0,c.colorToken??"neutral",c.wipLimit??null,c.version);
  for (const task of data.tasks) insertTask(database, task);
  for (const task of data.tasks) for (const dependency of task.dependencies) if (data.tasks.some((item) => item.id === dependency)) database.db.prepare("INSERT OR IGNORE INTO task_dependencies(task_id,depends_on_task_id) VALUES(?,?)").run(task.id,dependency);
  for (const c of data.comments) database.db.prepare("INSERT INTO comments(id,task_id,author,body,created_at,version) VALUES(?,?,?,?,?,?)").run(c.id,c.taskId,c.author??"system",c.body,c.createdAt??new Date().toISOString(),c.version);
  for (const a of data.attachments) database.db.prepare("INSERT INTO attachments(id,task_id,name,managed_path,mime_type,size,checksum,created_at,version) VALUES(?,?,?,?,?,?,?,?,?)").run(a.id,a.taskId,a.name,a.managedPath??`${a.id}.bin`,a.mimeType??"application/octet-stream",a.size,a.checksum,a.createdAt??new Date().toISOString(),a.version);
  for (const s of data.sessions) database.db.prepare("INSERT INTO session_associations(id,task_id,session_id,cwd,purpose,access_mode,state,summary,last_reported_at,active,version) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(s.id,s.taskId,s.sessionId,s.cwd??"",s.purpose??"other",s.accessMode??"read_only",s.state??"unknown",s.summary??"",s.lastReportedAt??new Date().toISOString(),s.active?1:0,s.version);
  for (const r of data.executionResults) database.db.prepare("INSERT INTO execution_results(id,task_id,session_id,evidence_json,created_at,version) VALUES(?,?,?,?,?,?)").run(r.id,r.taskId,r.sessionId,JSON.stringify(r.evidence??{}),r.createdAt??new Date().toISOString(),r.version);
  for (const a of data.auditEvents) database.db.prepare("INSERT INTO audit_events(id,entity_type,entity_id,operation,actor,source,previous_json,next_json,correlation_id,idempotency_key,timestamp) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(a.id,a.entityType,a.entityId,a.operation??"imported",a.actor??"system",a.source??"backup",a.previous?JSON.stringify(a.previous):null,a.next?JSON.stringify(a.next):null,a.correlationId??a.id,a.idempotencyKey??null,a.timestamp??new Date().toISOString());
  for (const task of data.tasks) refreshTaskSearch(database, task.id);
}

function insertTask(database: DatabaseHandle, t: BackupTask): void {
  const now = new Date().toISOString();
  database.db.prepare("INSERT INTO tasks(id,task_key,project_id,column_id,visual_column_id,task_position,parent_task_id,source_task_id,title,description,acceptance_criteria_json,lifecycle_state,priority,labels_json,assignee,due_date,dependencies_json,blocked_by_json,execution_mode,branch,worktree_path,unread_kinds_json,archived,deleted_at,created_at,updated_at,completed_at,version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(t.id,t.key??t.id,t.projectId,t.columnId,t.visualColumnId,t.order??0,t.parentTaskId,t.sourceTaskId,t.title,t.description??"",JSON.stringify(t.acceptanceCriteria??[]),t.lifecycleState??"todo",t.priority??"medium",JSON.stringify(t.labels??[]),t.assignee??null,t.dueDate??null,JSON.stringify(t.dependencies),JSON.stringify(t.blockedBy),t.executionMode??"current_directory",t.branch??null,t.worktreePath??null,JSON.stringify(t.unreadKinds??[]),t.archived?1:0,t.deletedAt??null,t.createdAt??now,t.updatedAt??now,t.completedAt??null,t.version);
}
