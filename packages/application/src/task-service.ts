import { randomUUID } from "node:crypto";
import { dirname, isAbsolute, normalize, relative, resolve } from "node:path";

import type { BindProjectCommand, CreateTaskCommand, UpdateTaskInput } from "../../contracts/src/index.js";
import {
  CommentRepository,
  AuditRepository,
  ExecutionResultRepository,
  IdempotencyStore,
  ProjectRepository,
  SessionRepository,
  TaskRepository,
  type DatabaseHandle
} from "../../db/src/index.js";
import {
  createAuditEvent,
  DomainError,
  transitionTask,
  type Project,
  type Comment,
  type ReviewEvidence,
  type SessionPurpose,
  type SessionAssociation,
  type SessionState,
  type Task
} from "../../domain/src/index.js";
import { createWorktree, detectProjectType, taskBranchName } from "../../git/src/index.js";
import type { OperationContext } from "./context.js";

export interface TaskboardServiceDependencies {
  detectProjectType?: (path: string) => Promise<"git" | "directory">;
  createWorktree?: typeof createWorktree;
  createId?: () => string;
}

export interface SessionContext {
  sessionId: string;
  cwd: string;
}

export interface BindProjectInput extends BindProjectCommand, Partial<SessionContext> {
}

export interface StartTaskInput extends Partial<SessionContext> {
  taskId: string;
  expectedVersion: number;
  idempotencyKey: string;
  baseRef?: string;
}

export interface ProgressInput extends Partial<SessionContext> {
  taskId: string;
  expectedVersion: number;
  idempotencyKey: string;
  summary: string;
  state: SessionState;
}

export interface UpdateSessionInput extends ProgressInput {
  purpose: SessionPurpose;
}

export interface AddCommentInput extends Partial<SessionContext> {
  taskId: string;
  body: string;
  idempotencyKey: string;
}

export interface RequestAttentionInput extends Partial<SessionContext> {
  taskId: string;
  expectedVersion: number;
  kind: "input_required" | "permission_required" | "execution_failed" | "stale";
  message: string;
  idempotencyKey: string;
}

export interface SubmitReviewInput extends Partial<SessionContext> {
  taskId: string;
  expectedVersion: number;
  idempotencyKey: string;
  evidence: ReviewEvidence;
}

function containsPath(projectPath: string, cwd: string): boolean {
  const normalizedProject = normalize(resolve(projectPath));
  const normalizedCwd = normalize(resolve(cwd));
  const child = relative(normalizedProject, normalizedCwd);
  return child === "" || (!child.startsWith("..") && !isAbsolute(child));
}

function projectDisplayName(path: string): string {
  const normalized = normalize(path).replace(/[\\/]$/, "");
  return normalized.split(/[\\/]/).at(-1) || "Project";
}

function worktreePermissionOperation(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  const code = (error as NodeJS.ErrnoException).code;
  if (code !== "EPERM" && code !== "EACCES") return null;
  const syscall = "syscall" in error ? (error as NodeJS.ErrnoException).syscall : undefined;
  return typeof syscall === "string" && syscall.length > 0 ? syscall : "create_worktree";
}

export class TaskboardService {
  private readonly projects: ProjectRepository;
  private readonly tasks: TaskRepository;
  private readonly sessions: SessionRepository;
  private readonly results: ExecutionResultRepository;
  private readonly comments: CommentRepository;
  private readonly idempotency: IdempotencyStore;
  private readonly audit: AuditRepository;
  private readonly projectType: (path: string) => Promise<"git" | "directory">;
  private readonly worktreeCreator: typeof createWorktree;
  private readonly createId: () => string;

  constructor(
    private readonly database: DatabaseHandle,
    dependencies: TaskboardServiceDependencies = {}
  ) {
    this.projects = new ProjectRepository(database);
    this.tasks = new TaskRepository(database);
    this.sessions = new SessionRepository(database);
    this.results = new ExecutionResultRepository(database);
    this.comments = new CommentRepository(database);
    this.idempotency = new IdempotencyStore(database);
    this.audit = new AuditRepository(database);
    this.projectType = dependencies.detectProjectType ?? detectProjectType;
    this.worktreeCreator = dependencies.createWorktree ?? createWorktree;
    this.createId = dependencies.createId ?? randomUUID;
  }

  async bindProject(input: BindProjectInput, context: OperationContext): Promise<{ project: Project; correlationId: string }> {
    const projectPath = normalize(resolve(input.projectPath));
    return this.idempotency.getOrCreateAsync(input.idempotencyKey, "bind-project", async () => {
      const existing = this.projects.findByPath(projectPath);
      if (existing) return { project: existing, correlationId: this.createId() };
      const type = await this.projectType(projectPath);
      const project = this.projects.create({
        id: this.createId(),
        name: input.displayName?.trim() || projectDisplayName(projectPath),
        path: projectPath,
        type,
        worktreeBasePath: type === "git" ? resolve(dirname(projectPath), ".codex-taskboard-worktrees") : null
      });
      const correlationId = this.createId();
      this.audit.appendOnce(createAuditEvent({ id: this.createId(), entityType: "project", entityId: project.id, operation: "project.bound", actor: context.actor, source: context.source, previous: null, next: { name: project.name, path: project.path, type: project.type }, correlationId, idempotencyKey: input.idempotencyKey }));
      return { project, correlationId };
    });
  }

  async createTask(input: CreateTaskCommand & Partial<SessionContext>, context: OperationContext): Promise<{ task: Task; project: Project; correlationId: string }> {
    const project = this.resolveProject(input.projectId, context);
    const numeric = this.nextTaskNumber(project.id);
    const prefix = project.name.replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase() || "TASK";
    const task = this.tasks.create({
      id: this.createId(),
      key: `${prefix}-${numeric}`,
      projectId: project.id,
      title: input.title,
      description: input.description,
      acceptanceCriteria: input.acceptanceCriteria,
      priority: input.priority,
      labels: input.labels,
      dueDate: input.dueDate,
      parentTaskId: input.parentTaskId ?? null,
      sourceTaskId: input.sourceTaskId ?? null,
      executionMode: input.executionMode ?? (project.type === "git" ? "worktree" : "current_directory")
    }, input.idempotencyKey);
    if (context.session) {
      this.sessions.upsert({
        id: this.createId(),
        taskId: task.id,
        sessionId: context.session.sessionId,
        cwd: context.session.cwd,
        purpose: "implementation",
        accessMode: "read_only",
        state: "active",
        summary: "Task created from this Codex session.",
        active: true
      }, `${input.idempotencyKey}:session`);
    }
    const createdTask = this.tasks.get(task.id)!; const correlationId = this.createId();
    this.audit.appendOnce(createAuditEvent({ id: this.createId(), entityType: "task", entityId: task.id, operation: "task.created", actor: context.actor, source: context.source, previous: null, next: { key: task.key, title: task.title, labels: task.labels, dueDate: task.dueDate, executionMode: task.executionMode, parentTaskId: task.parentTaskId, sourceTaskId: task.sourceTaskId, ...(context.session ? { sessionId: context.session.sessionId } : {}) }, correlationId, idempotencyKey: input.idempotencyKey }));
    return { task: createdTask, project, correlationId };
  }

  async startTask(input: StartTaskInput, context: OperationContext): Promise<{ task: Task; session: SessionAssociation; correlationId: string }> {
    return this.idempotency.getOrCreateAsync(input.idempotencyKey, "start-task", async () => {
      const sessionContext = this.requireSessionContext(context);
      const current = this.requireTask(input.taskId, input.expectedVersion);
      const project = this.projects.get(current.projectId)!;
      let task = current;
      let executionCwd = project.path;
      if (project.type === "git" && current.executionMode === "worktree") {
        const destinationPath = resolve(project.worktreeBasePath ?? resolve(dirname(project.path), ".codex-taskboard-worktrees"), current.key);
        const branch = taskBranchName(current.key);
        let worktree;
        try {
          worktree = await this.worktreeCreator({
            projectPath: project.path,
            taskId: current.key,
            destinationPath,
            baseRef: input.baseRef ?? project.defaultBranch ?? "HEAD"
          });
        } catch (error) {
          if (error instanceof Error && error.message === "GIT_BRANCH_COLLISION") {
            throw new DomainError("GIT_BRANCH_COLLISION", "Task worktree branch already exists.", {
              branch,
              destinationPath,
              taskId: current.id,
              taskKey: current.key,
            });
          }
          const operation = worktreePermissionOperation(error);
          if (operation) {
            throw new DomainError("WORKTREE_PERMISSION_DENIED", "Taskboard runtime cannot write the task worktree destination.", {
              branch,
              destinationPath,
              operation,
              taskId: current.id,
              taskKey: current.key,
            });
          }
          throw error;
        }
        task = this.tasks.update(current.id, current.version, {
          branch: worktree.branch,
          worktreePath: worktree.path
        });
        executionCwd = worktree.path;
        this.sessions.acquireWriteLock(worktree.path, sessionContext.sessionId);
      }
      const transitioned = transitionTask({
        task,
        target: "in_progress",
        actor: context.actor,
        source: context.source === "mcp" ? "mcp" : "manual",
        targetColumnId: `${task.projectId}:in_progress`
      });
      task = this.tasks.update(task.id, task.version, {
        lifecycleState: transitioned.task.lifecycleState,
        columnId: transitioned.task.columnId,
        visualColumnId: transitioned.task.visualColumnId
      });
      const session = this.sessions.upsert({
        id: this.createId(),
        taskId: task.id,
        sessionId: sessionContext.sessionId,
        cwd: executionCwd,
        purpose: "implementation",
        accessMode: "writable",
        state: "active",
        summary: "Task execution started.",
        active: true
      }, `${input.idempotencyKey}:session`);
      const correlationId = this.createId();
      this.audit.appendOnce(createAuditEvent({ id: this.createId(), entityType: "task", entityId: task.id, operation: "task.started", actor: context.actor, source: context.source, previous: { lifecycleState: current.lifecycleState }, next: { lifecycleState: task.lifecycleState, sessionId: sessionContext.sessionId, cwd: executionCwd, branch: task.branch }, correlationId, idempotencyKey: input.idempotencyKey }));
      return { task: this.tasks.get(task.id)!, session, correlationId };
    });
  }

  async updateProgress(input: ProgressInput, context: OperationContext): Promise<{ task: Task; session: SessionAssociation; correlationId: string }> {
    const sessionContext = this.requireSessionContext(context);
    const task = this.requireTask(input.taskId, input.expectedVersion);
    const session = this.sessions.upsert({
      id: this.createId(),
      taskId: task.id,
      sessionId: sessionContext.sessionId,
      cwd: sessionContext.cwd,
      purpose: "implementation",
      accessMode: task.worktreePath ? "writable" : "read_only",
      state: input.state,
      summary: input.summary,
      active: input.state !== "complete" && input.state !== "failed"
    }, input.idempotencyKey);
    const correlationId = this.createId();
    this.audit.appendOnce(createAuditEvent({ id: this.createId(), entityType: "task", entityId: task.id, operation: "task.progress", actor: context.actor, source: context.source, previous: null, next: { state: input.state, summary: input.summary, sessionId: sessionContext.sessionId }, correlationId, idempotencyKey: input.idempotencyKey }));
    return { task: this.tasks.get(task.id)!, session, correlationId };
  }

  async updateSession(input: UpdateSessionInput, context: OperationContext): Promise<{ task: Task; session: SessionAssociation; correlationId: string }> {
    const sessionContext = this.requireSessionContext(context);
    const task = this.requireTask(input.taskId, input.expectedVersion);
    const existing = this.sessions.get(task.id, sessionContext.sessionId);
    const session = this.sessions.upsert({
      id: existing?.id ?? this.createId(),
      taskId: task.id,
      sessionId: sessionContext.sessionId,
      cwd: sessionContext.cwd,
      purpose: input.purpose,
      accessMode: existing?.accessMode ?? "read_only",
      state: input.state,
      summary: input.summary,
      active: input.state !== "complete" && input.state !== "failed"
    }, input.idempotencyKey);
    const correlationId = this.createId();
    this.audit.appendOnce(createAuditEvent({ id: this.createId(), entityType: "task", entityId: task.id, operation: "session.updated", actor: context.actor, source: context.source, previous: existing ? { purpose: existing.purpose, state: existing.state } : null, next: { purpose: session.purpose, state: session.state, sessionId: session.sessionId }, correlationId, idempotencyKey: input.idempotencyKey }));
    return { task: this.tasks.get(task.id)!, session, correlationId };
  }

  addComment(input: AddCommentInput, context: OperationContext): { task: Task; comment: Comment; correlationId: string } {
    const task = this.getTask(input.taskId);
    if (!task) throw new DomainError("TASK_NOT_FOUND", "Task does not exist.", { taskId: input.taskId });
    const comment = this.comments.create({
      id: this.createId(),
      taskId: task.id,
      author: context.actor,
      body: input.body.trim()
    }, input.idempotencyKey);
    const correlationId = this.createId();
    this.audit.appendOnce(createAuditEvent({ id: this.createId(), entityType: "task", entityId: task.id, operation: "comment.added", actor: context.actor, source: context.source, previous: null, next: { commentId: comment.id }, correlationId, idempotencyKey: input.idempotencyKey }));
    return { task: this.tasks.get(task.id)!, comment, correlationId };
  }

  requestAttention(input: RequestAttentionInput, context: OperationContext): { task: Task; correlationId: string } {
    return this.idempotency.getOrCreate(input.idempotencyKey, "request-attention", () => {
      const current = this.requireTask(input.taskId, input.expectedVersion);
      const task = this.tasks.update(current.id, current.version, {
        unreadKinds: Array.from(new Set([...current.unreadKinds, input.kind]))
      });
      this.comments.create({
        id: this.createId(),
        taskId: task.id,
        author: "system",
        body: input.message.trim()
      }, `${input.idempotencyKey}:comment`);
      const correlationId = this.createId();
      this.audit.appendOnce(createAuditEvent({ id: this.createId(), entityType: "task", entityId: task.id, operation: "attention.requested", actor: context.actor, source: context.source, previous: { unreadKinds: current.unreadKinds }, next: { unreadKinds: task.unreadKinds, kind: input.kind }, correlationId, idempotencyKey: input.idempotencyKey }));
      return { task, correlationId };
    });
  }

  async submitReview(input: SubmitReviewInput, context: OperationContext): Promise<{
    task: Task;
    evidence: ReviewEvidence;
    correlationId: string;
  }> {
    return this.idempotency.getOrCreate(input.idempotencyKey, "submit-review", () => {
      const sessionContext = this.requireSessionContext(context);
      const current = this.requireTask(input.taskId, input.expectedVersion);
      const transitioned = transitionTask({
        task: current,
        target: "in_review",
        actor: context.actor,
        source: context.source === "mcp" ? "mcp" : "manual",
        targetColumnId: `${current.projectId}:in_review`,
        reviewEvidence: input.evidence
      });
      const task = this.tasks.update(current.id, current.version, {
        lifecycleState: transitioned.task.lifecycleState,
        columnId: transitioned.task.columnId,
        visualColumnId: transitioned.task.visualColumnId,
        unreadKinds: Array.from(new Set([...current.unreadKinds, "review_requested"]))
      });
      const result = this.results.create({
        id: this.createId(),
        taskId: task.id,
        sessionId: sessionContext.sessionId,
        evidence: input.evidence
      }, `${input.idempotencyKey}:evidence`);
      const correlationId = this.createId();
      this.audit.appendOnce(createAuditEvent({ id: this.createId(), entityType: "task", entityId: task.id, operation: "review.submitted", actor: context.actor, source: context.source, previous: { lifecycleState: current.lifecycleState }, next: { lifecycleState: task.lifecycleState, evidenceId: result.id }, correlationId, idempotencyKey: input.idempotencyKey }));
      return { task: this.tasks.get(task.id)!, evidence: input.evidence, correlationId };
    });
  }

  getTask(taskId: string): Task | undefined {
    return this.tasks.get(taskId);
  }

  listProjects(): Project[] {
    return this.projects.list();
  }

  listTasks(projectId: string): Task[] {
    return this.tasks.listByProject(projectId);
  }

  search(query: string): Task[] {
    return this.tasks.search(query);
  }

  updateTask(input: UpdateTaskInput, context: OperationContext): { task: Task; correlationId: string } {
    const current = this.requireTask(input.taskId, input.expectedVersion);
    const task = this.tasks.update(current.id, current.version, input.patch);
    const correlationId = this.createId();
    this.audit.appendOnce(createAuditEvent({
      id: this.createId(), entityType: "task", entityId: task.id,
      operation: "task.updated", actor: context.actor, source: context.source,
      previous: { ...current }, next: { ...task }, correlationId, idempotencyKey: null,
    }));
    return { task, correlationId };
  }

  private requireTask(id: string, expectedVersion: number): Task {
    const task = this.tasks.get(id);
    if (!task) throw new DomainError("TASK_NOT_FOUND", "Task does not exist.", { taskId: id });
    if (task.version !== expectedVersion) {
      throw new DomainError("VERSION_CONFLICT", "Task version is stale.", { latest: task });
    }
    return task;
  }

  private findProjectForCwd(cwd: string): Project | undefined {
    return this.projects.list()
      .filter((project) => containsPath(project.path, cwd))
      .sort((a, b) => b.path.length - a.path.length)[0];
  }

  private resolveProject(projectId: string | undefined, context: OperationContext): Project {
    const project = projectId
      ? this.projects.get(projectId)
      : context.session
        ? this.findProjectForCwd(context.session.cwd)
        : undefined;
    if (!project) throw new DomainError("PROJECT_BINDING_REQUIRED", "Select or bind a Taskboard project.");
    return project;
  }

  private requireSessionContext(context: OperationContext): NonNullable<OperationContext["session"]> {
    if (!context.session) throw new DomainError("PROJECT_BINDING_REQUIRED", "A Codex session is required for this operation.");
    return context.session;
  }

  private nextTaskNumber(projectId: string): number {
    return this.tasks.nextTaskNumber(projectId);
  }
}
