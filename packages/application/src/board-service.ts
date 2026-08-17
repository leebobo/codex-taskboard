import {
  AttachmentRepository,
  AuditRepository,
  CommentRepository,
  ExecutionResultRepository,
  IdempotencyStore,
  ProjectRepository,
  SessionRepository,
  TaskRepository,
  type DatabaseHandle
} from "../../db/src/index.js";
import { createAuditEvent, DomainError, moveTaskToColumn, transitionTask, type SessionAssociation, type Task } from "../../domain/src/index.js";
import { buildMergeCommand, getDiff } from "../../git/src/index.js";
import type { OperationContext } from "./context.js";

export interface UiServiceOptions { storagePath: string; attachmentRoot?: string; staleAfterMs?: number; now?: () => number }

export class TaskboardUiService {
  private readonly projects: ProjectRepository;
  private readonly tasks: TaskRepository;
  private readonly sessions: SessionRepository;
  private readonly comments: CommentRepository;
  private readonly results: ExecutionResultRepository;
  private readonly audit: AuditRepository;
  private readonly attachments: AttachmentRepository;
  private readonly idempotency: IdempotencyStore;
  private readonly purgeSelections = new Map<string, { taskIds: string[]; token: string }>();

  constructor(private readonly database: DatabaseHandle, private readonly options: UiServiceOptions) {
    this.projects = new ProjectRepository(database); this.tasks = new TaskRepository(database); this.sessions = new SessionRepository(database);
    this.comments = new CommentRepository(database); this.results = new ExecutionResultRepository(database); this.audit = new AuditRepository(database); this.attachments = new AttachmentRepository(database); this.idempotency = new IdempotencyStore(database);
  }

  snapshot(selectedProjectId?: string | null) {
    const projects = this.projects.list();
    const selected = selectedProjectId && projects.some((project) => project.id === selectedProjectId) ? selectedProjectId : projects[0]?.id ?? null;
    const sessionStates = new Map<string, string[]>();
    if (selected) for (const rawSession of this.sessions.listByProject(selected)) {
      const session = this.presentSession(rawSession);
      const states = sessionStates.get(session.taskId) ?? [];
      states.push(session.state);
      sessionStates.set(session.taskId, states);
    }
    const tasks = selected ? this.tasks.listByProject(selected).map((task) => ({ ...task, sessionStates: sessionStates.get(task.id) ?? [] })) : [];
    const unreadCounts = this.tasks.unreadCountsByProject();
    return {
      service: { status: "online" as const, storagePath: this.options.storagePath, version: "0.1.0" },
      projects: projects.map((project) => ({ id: project.id, name: project.name, path: project.path, type: project.type, unreadCount: unreadCounts.get(project.id) ?? 0 })),
      selectedProjectId: selected,
      columns: selected ? this.projects.listColumns(selected).map((column) => ({ id: column.id, projectId: column.projectId, name: column.name, semanticType: column.semanticType, order: column.order, hidden: column.hidden, colorToken: column.colorToken, wipLimit: column.wipLimit, version: column.version })) : [],
      tasks,
      selectedTask: null
    };
  }

  async detail(taskId: string) {
    const task = this.requireTask(taskId);
    const project = this.projects.get(task.projectId)!;
    let git: { diff: Awaited<ReturnType<typeof getDiff>>; mergeCommand: string } | null = null;
    if (task.worktreePath && task.branch) {
      try {
        git = { diff: await getDiff(task.worktreePath, project.defaultBranch ?? "HEAD"), mergeCommand: buildMergeCommand({ branch: task.branch, targetBranch: project.defaultBranch ?? "main" }) };
      } catch { git = null; }
    }
    return {
      taskId,
      sessions: this.sessions.listByTask(taskId).map((session) => this.presentSession(session)),
      comments: this.comments.listByTask(taskId),
      executionResults: this.results.listByTask(taskId).map((result) => ({ id: result.id, ...result.evidence, createdAt: result.createdAt })),
      auditEvents: this.audit.listForEntity("task", taskId).map(({ id, operation, actor, source, previous, next, correlationId, timestamp }) => ({ id, operation, actor, source, previous, next, correlationId, timestamp })),
      subtasks: this.tasks.listByProject(task.projectId).filter((item) => item.parentTaskId === taskId),
      attachments: this.attachments.listByTask(taskId),
      parent: task.parentTaskId ? this.tasks.get(task.parentTaskId) ?? null : null,
      relatedTasks: Array.from(new Set([...task.dependencies, ...task.blockedBy])).map((id) => this.tasks.get(id)).filter(Boolean),
      git
    };
  }

  search(query: string) {
    const projectNames = new Map(this.projects.list().map((project) => [project.id, project.name]));
    const columnNames = new Map((this.database.db.prepare("SELECT id, name FROM columns").all() as Array<{ id: string; name: string }>).map((column) => [column.id, column.name]));
    const tasks = this.tasks.search(query);
    const sessionStates = new Map<string, string[]>();
    for (const rawSession of this.sessions.listByTaskIds(tasks.map((task) => task.id))) {
      const session = this.presentSession(rawSession);
      const states = sessionStates.get(session.taskId) ?? [];
      states.push(session.state);
      sessionStates.set(session.taskId, states);
    }
    return tasks.map((task) => ({
      taskId: task.id, taskKey: task.key, projectId: task.projectId, title: task.title,
      projectName: projectNames.get(task.projectId) ?? "Unknown", excerpt: task.description || task.acceptanceCriteria.join(" "),
      lifecycleState: task.lifecycleState, priority: task.priority, labels: task.labels, assignee: task.assignee ?? null,
      sessionStates: sessionStates.get(task.id) ?? [], dueDate: task.dueDate ?? null, unreadKinds: task.unreadKinds,
      blockedBy: task.blockedBy, archived: task.archived, visualColumnId: task.visualColumnId,
      columnName: columnNames.get(task.visualColumnId) ?? task.visualColumnId, deletedAt: task.deletedAt
    }));
  }

  recycleBin() {
    return this.tasks.listDeleted();
  }

  createCustomColumn(input: { projectId: string; name: string; idempotencyKey: string }, context: OperationContext = browserContext) {
    const project = this.projects.get(input.projectId);
    if (!project) throw new DomainError("PROJECT_BINDING_REQUIRED", "Project does not exist.", { projectId: input.projectId });
    const name = input.name.trim();
    if (!name) throw new DomainError("INVALID_TRANSITION", "Column name is required.");
    this.idempotency.getOrCreate(input.idempotencyKey, "create-custom-column", () => {
      const column = this.projects.createColumn({ id: crypto.randomUUID(), projectId: project.id, name, semanticType: "custom", colorToken: "neutral" });
      this.recordEntity("column", column.id, "column.created", null, { projectId: project.id, name: column.name, order: column.order }, input.idempotencyKey, context);
      return column;
    });
    return this.snapshot(project.id);
  }

  updateColumn(input: { columnId: string; expectedVersion: number; name?: string; hidden?: boolean; wipLimit?: number | null }, context: OperationContext = browserContext) {
    const current = this.projects.getColumn(input.columnId);
    if (!current) throw new DomainError("INVALID_TRANSITION", "Column does not exist.", { columnId: input.columnId });
    const changed = this.projects.updateColumn(input.columnId, input.expectedVersion, { name: input.name, hidden: input.hidden, wipLimit: input.wipLimit });
    this.recordEntity("column", changed.id, "column.updated", { name: current.name, hidden: current.hidden, wipLimit: current.wipLimit }, { name: changed.name, hidden: changed.hidden, wipLimit: changed.wipLimit }, null, context);
    return this.snapshot(changed.projectId);
  }

  reorderColumn(input: { columnId: string; expectedVersion: number; targetPosition: number }, context: OperationContext = browserContext) {
    const current = this.projects.getColumn(input.columnId);
    if (!current) throw new DomainError("INVALID_TRANSITION", "Column does not exist.", { columnId: input.columnId });
    const changed = this.projects.reorderColumn(input.columnId, input.expectedVersion, input.targetPosition);
    this.recordEntity("column", changed.id, "column.reordered", { order: current.order }, { order: changed.order }, null, context);
    return this.snapshot(changed.projectId);
  }

  moveTask(input: { taskId: string; targetColumnId: string; expectedVersion: number; targetPosition?: number }, context: OperationContext = browserContext) {
    const task = this.requireVersion(input.taskId, input.expectedVersion);
    const column = this.projects.listColumns(task.projectId).find((item) => item.id === input.targetColumnId);
    if (!column) throw new DomainError("INVALID_TRANSITION", "Target column does not exist.");
    if (column.semanticType === "in_review") throw new DomainError("REVIEW_EVIDENCE_INCOMPLETE", "Review evidence is required before moving to review.");
    if (column.semanticType === "done") throw new DomainError("USER_ACCEPTANCE_REQUIRED", "Only explicit user acceptance can complete a task.");
    const moved = column.semanticType === "custom" || column.semanticType === task.lifecycleState ? moveTaskToColumn(task, column) : transitionTask({ task, target: column.semanticType, actor: context.actor, source: "manual", targetColumnId: column.id }).task;
    const changed = this.tasks.move(task.id, task.version, moved.visualColumnId, input.targetPosition ?? Number.MAX_SAFE_INTEGER, moved.lifecycleState);
    this.record(task.id, "task.moved", { columnId: task.visualColumnId, lifecycleState: task.lifecycleState }, { columnId: changed.visualColumnId, lifecycleState: changed.lifecycleState }, null, context);
    return this.snapshot(task.projectId);
  }

  moveTasks(input: { tasks: Array<{ taskId: string; expectedVersion: number }>; targetColumnId: string }, context: OperationContext = browserContext) {
    if (input.tasks.length === 0) throw new DomainError("INVALID_TRANSITION", "Select at least one task.");
    const selectedTasks = input.tasks.map((item) => this.requireVersion(item.taskId, item.expectedVersion));
    const projectId = selectedTasks[0]!.projectId;
    if (selectedTasks.some((task) => task.projectId !== projectId)) throw new DomainError("INVALID_TRANSITION", "Batch moves must stay within one project.");
    const column = this.projects.listColumns(projectId).find((item) => item.id === input.targetColumnId);
    if (!column) throw new DomainError("INVALID_TRANSITION", "Target column does not exist.");
    if (column.semanticType === "in_review") throw new DomainError("REVIEW_EVIDENCE_INCOMPLETE", "Review evidence is required before moving to review.");
    if (column.semanticType === "done") throw new DomainError("USER_ACCEPTANCE_REQUIRED", "Only explicit user acceptance can complete a task.");
    this.database.transaction(() => {
      for (const task of selectedTasks) {
        const moved = column.semanticType === "custom" || column.semanticType === task.lifecycleState
          ? moveTaskToColumn(task, column)
          : transitionTask({ task, target: column.semanticType, actor: context.actor, source: "manual", targetColumnId: column.id }).task;
        const changed = this.tasks.move(task.id, task.version, moved.visualColumnId, Number.MAX_SAFE_INTEGER, moved.lifecycleState);
        this.record(task.id, "task.moved", { columnId: task.visualColumnId, lifecycleState: task.lifecycleState }, { columnId: changed.visualColumnId, lifecycleState: changed.lifecycleState }, null, context);
      }
    });
    return this.snapshot(projectId);
  }

  acceptReview(input: { taskId: string; expectedVersion: number; note: string; confirmationToken: string }, context: OperationContext = browserContext) {
    const task = this.requireVersion(input.taskId, input.expectedVersion);
    if (context.actor !== "user") throw new DomainError("USER_ACCEPTANCE_REQUIRED", "Only an explicit user acceptance can complete a task.");
    if (input.confirmationToken !== `ACCEPT ${task.key}`) throw new Error("CONFIRMATION_TOKEN_INVALID");
    const transitioned = transitionTask({ task, target: "done", actor: "user", source: "acceptance", acceptance: { note: input.note }, targetColumnId: `${task.projectId}:done` });
    const evidence = this.results.listByTask(task.id)[0] ?? null;
    const accepted = this.tasks.update(task.id, task.version, { lifecycleState: "done", columnId: transitioned.task.columnId, visualColumnId: transitioned.task.visualColumnId, completedAt: transitioned.task.completedAt, unreadKinds: [] });
    this.record(task.id, "review.accepted", { lifecycleState: task.lifecycleState }, { lifecycleState: accepted.lifecycleState, note: input.note.trim(), evidenceId: evidence?.id ?? null, evidence: evidence?.evidence ?? null }, null, context);
    return this.snapshot(task.projectId);
  }

  rejectReview(input: { taskId: string; expectedVersion: number; reason: string }, context: OperationContext = browserContext) {
    const task = this.requireVersion(input.taskId, input.expectedVersion);
    const transitioned = transitionTask({ task, target: "in_progress", actor: "user", source: "rejection", rejectionReason: input.reason, targetColumnId: `${task.projectId}:in_progress` });
    this.comments.create({ id: crypto.randomUUID(), taskId: task.id, author: "user", body: `Review rejected: ${input.reason.trim()}` }, `reject:${task.id}:${task.version}`);
    const rejected = this.tasks.update(task.id, task.version, { lifecycleState: "in_progress", columnId: transitioned.task.columnId, visualColumnId: transitioned.task.visualColumnId, unreadKinds: [] });
    this.record(task.id, "review.rejected", { lifecycleState: task.lifecycleState }, { lifecycleState: rejected.lifecycleState, reason: input.reason.trim() }, null, context);
    return this.snapshot(task.projectId);
  }

  markRead(input: { taskIds: string[] }, context: OperationContext = browserContext) {
    let projectId: string | null = null;
    this.database.transaction(() => { for (const id of input.taskIds) { const task = this.requireTask(id); projectId ??= task.projectId; if (task.unreadKinds.length) this.tasks.update(task.id, task.version, { unreadKinds: [] }); } });
    return this.snapshot(projectId);
  }

  archiveTasks(input: { tasks: Array<{ taskId: string; expectedVersion: number }>; archived?: boolean }, context: OperationContext = browserContext) {
    let projectId: string | null = null;
    const target = input.archived ?? true;
    this.database.transaction(() => { for (const item of input.tasks) { const task = this.requireVersion(item.taskId, item.expectedVersion); projectId ??= task.projectId; const changed = this.tasks.update(task.id, task.version, { archived: target }); this.record(task.id, target ? "task.archived" : "task.unarchived", { archived: task.archived }, { archived: changed.archived }, null, context); } });
    return this.snapshot(projectId);
  }

  duplicateTask(input: { taskId: string; mode: "copy" | "subtask"; idempotencyKey: string }, context: OperationContext = browserContext) {
    const source = this.requireTask(input.taskId);
    const project = this.projects.get(source.projectId)!;
    const nextNumber = this.tasks.nextTaskNumber(project.id);
    const prefix = project.name.replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase() || "TASK";
    const created = this.tasks.create({
      id: crypto.randomUUID(), key: `${prefix}-${nextNumber}`, projectId: project.id,
      title: input.mode === "copy" ? `${source.title} (copy)` : `Subtask: ${source.title}`,
      description: source.description, acceptanceCriteria: source.acceptanceCriteria, priority: source.priority,
      executionMode: source.executionMode,
      parentTaskId: input.mode === "subtask" ? source.id : null,
      sourceTaskId: input.mode === "copy" ? source.id : null
    }, input.idempotencyKey);
    this.record(created.id, input.mode === "copy" ? "task.copied" : "task.subtask_created", null, { sourceTaskId: source.id, key: created.key }, input.idempotencyKey, context);
    return this.snapshot(project.id);
  }

  softDelete(input: { taskId: string; expectedVersion: number }, context: OperationContext = browserContext) {
    const task = this.requireVersion(input.taskId, input.expectedVersion);
    const deleted = this.tasks.update(task.id, task.version, { deletedAt: new Date().toISOString() });
    this.record(task.id, "task.deleted", { deletedAt: null }, { deletedAt: deleted.deletedAt }, null, context);
    return this.snapshot(task.projectId);
  }

  restoreTask(input: { taskId: string; expectedVersion: number }, context: OperationContext = browserContext) {
    const task = this.requireVersion(input.taskId, input.expectedVersion);
    const restored = this.tasks.update(task.id, task.version, { deletedAt: null });
    this.record(task.id, "task.restored", { deletedAt: task.deletedAt }, { deletedAt: restored.deletedAt }, null, context);
    return this.snapshot(task.projectId);
  }

  preparePurge(input: { taskId: string }) {
    const task = this.requireTask(input.taskId);
    if (!task.deletedAt) throw new Error("TASK_NOT_IN_RECYCLE_BIN");
    return this.preparePurgeTasks([task], `DELETE ${task.key}`);
  }

  prepareEmptyRecycleBin() {
    const tasks = this.tasks.listDeleted();
    if (tasks.length === 0) throw new Error("RECYCLE_BIN_EMPTY");
    return this.preparePurgeTasks(tasks, `DELETE ALL ${tasks.length}`);
  }

  async confirmPurge(input: { selectionId: string; confirmationToken: string }, context: OperationContext = browserContext) {
    const selected = this.purgeSelections.get(input.selectionId);
    if (!selected) throw new Error("PURGE_SELECTION_INVALID");
    if (input.confirmationToken !== selected.token) throw new Error("PURGE_CONFIRMATION_INVALID");
    const tasks = selected.taskIds.map((taskId) => this.requireTask(taskId));
    if (tasks.some((task) => !task.deletedAt)) throw new Error("TASK_NOT_IN_RECYCLE_BIN");
    const staged: Array<{ original: string; temporary: string }> = [];
    try {
      if (this.options.attachmentRoot) {
        for (const task of tasks) {
          for (const attachment of this.attachments.listByTask(task.id)) {
            const original = this.managedAttachmentPath(attachment.managedPath);
            const temporary = resolve(this.options.attachmentRoot, `.purge-${crypto.randomUUID()}-${basename(original)}`);
            try { await rename(original, temporary); staged.push({ original, temporary }); }
            catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
          }
        }
      }
      this.database.transaction(() => {
        for (const task of tasks) {
          this.record(task.id, "task.purged", { key: task.key, deletedAt: task.deletedAt }, null, null, context);
          const result = this.database.db.prepare("DELETE FROM tasks WHERE id = ? AND deleted_at IS NOT NULL").run(task.id);
          if (Number(result.changes) !== 1) throw new Error("TASK_PURGE_FAILED");
        }
      });
      this.purgeSelections.delete(input.selectionId);
      await Promise.all(staged.map((file) => rm(file.temporary, { force: true })));
      return this.snapshot(tasks[0]?.projectId ?? null);
    } catch (error) {
      await Promise.allSettled(staged.map((file) => rename(file.temporary, file.original)));
      throw error;
    }
  }

  private requireTask(id: string): Task { const task = this.tasks.get(id); if (!task) throw new DomainError("TASK_NOT_FOUND", "Task does not exist.", { taskId: id }); return task; }
  private requireVersion(id: string, expectedVersion: number): Task { const task = this.requireTask(id); if (task.version !== expectedVersion) throw new DomainError("VERSION_CONFLICT", "Task version is stale.", { latest: task }); return task; }
  private presentSession(session: SessionAssociation): SessionAssociation {
    const staleAfterMs = this.options.staleAfterMs ?? 30 * 60 * 1000;
    const now = this.options.now?.() ?? Date.now();
    const stale = session.active && now - Date.parse(session.lastReportedAt) > staleAfterMs;
    return stale ? { ...session, state: "unknown" } : session;
  }
  private preparePurgeTasks(tasks: Task[], token: string) {
    const selectionId = crypto.randomUUID();
    this.purgeSelections.set(selectionId, { taskIds: tasks.map((task) => task.id), token });
    const paths = this.options.attachmentRoot
      ? tasks.flatMap((task) => this.attachments.listByTask(task.id).map((attachment) => this.managedAttachmentPath(attachment.managedPath)))
      : [];
    return {
      selectionId,
      confirmationToken: token,
      impact: {
        summary: `Permanently remove ${tasks.length} task${tasks.length === 1 ? "" : "s"} and all managed attachments from Taskboard. Repository files, branches, and worktrees remain untouched.`,
        paths,
        branches: tasks.flatMap((task) => task.branch ? [task.branch] : []),
        worktrees: tasks.flatMap((task) => task.worktreePath ? [task.worktreePath] : []),
        taskCount: tasks.length,
        irreversible: true
      }
    };
  }
  private managedAttachmentPath(managedPath: string): string {
    if (!this.options.attachmentRoot || managedPath !== basename(managedPath)) throw new Error("ATTACHMENT_PATH_INVALID");
    const root = resolve(this.options.attachmentRoot);
    const target = resolve(root, managedPath);
    const child = relative(root, target);
    if (!child || child.startsWith("..")) throw new Error("ATTACHMENT_PATH_INVALID");
    return target;
  }
  private record(entityId: string, operation: string, previous: Record<string, unknown> | null, next: Record<string, unknown> | null, idempotencyKey: string | null = null, context: OperationContext = browserContext) { this.recordEntity("task", entityId, operation, previous, next, idempotencyKey, context); }
  private recordEntity(entityType: string, entityId: string, operation: string, previous: Record<string, unknown> | null, next: Record<string, unknown> | null, idempotencyKey: string | null = null, context: OperationContext = browserContext) { const correlationId = crypto.randomUUID(); this.audit.appendOnce(createAuditEvent({ id: crypto.randomUUID(), entityType, entityId, operation, actor: context.actor, source: context.source, previous, next, correlationId, idempotencyKey })); }
}

const browserContext: OperationContext = { actor: "user", source: "browser" };
import { rename, rm } from "node:fs/promises";
import { basename, relative, resolve } from "node:path";
