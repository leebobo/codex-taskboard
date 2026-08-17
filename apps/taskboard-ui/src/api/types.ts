export type LifecycleState = "todo" | "in_progress" | "in_review" | "done";
export type Priority = "low" | "medium" | "high" | "urgent";
export type UnreadKind = "review_requested" | "input_required" | "permission_required" | "execution_failed" | "stale";

export interface ProjectSummary { id: string; name: string; path: string; type: "git" | "directory"; unreadCount: number }
export interface BoardColumn { id: string; projectId: string; name: string; semanticType: LifecycleState | "custom"; order: number; hidden?: boolean; colorToken?: string; wipLimit: number | null; version?: number }
export interface BoardTask {
  id: string; key: string; projectId: string; columnId: string; visualColumnId: string; parentTaskId?: string | null;
  sourceTaskId?: string | null; title: string; description: string; acceptanceCriteria: string[]; lifecycleState: LifecycleState;
  priority: Priority; labels: string[]; assignee?: string | null; dueDate?: string | null; dependencies: string[]; blockedBy: string[];
  executionMode: "worktree" | "existing_branch" | "current_directory"; branch?: string | null; worktreePath?: string | null;
  sessionIds: string[]; sessionStates?: string[]; unreadKinds: UnreadKind[]; archived: boolean; deletedAt: string | null; createdAt: string; updatedAt: string;
  completedAt: string | null; order?: number; version: number;
}
export interface SessionSummary { id: string; taskId: string; sessionId: string; cwd: string; purpose: string; accessMode: "writable" | "read_only"; state: string; summary: string; lastReportedAt: string; active: boolean; version: number }
export interface TaskDetailSnapshot { taskId: string; sessions: SessionSummary[]; comments: Array<{ id: string; author: string; body: string; createdAt: string }>; executionResults: ReviewResult[]; auditEvents: AuditEventSummary[]; subtasks: BoardTask[]; attachments?: TaskAttachment[]; parent?: BoardTask | null; relatedTasks?: BoardTask[]; git?: TaskGitDetail | null }
export interface AuditEventSummary { id: string; operation: string; actor: string; source: string; previous: Record<string, unknown> | null; next: Record<string, unknown> | null; correlationId: string; timestamp: string }
export interface TaskAttachment { id: string; taskId: string; name: string; mimeType: string; size: number; checksum: string; createdAt: string }
export interface TaskGitDetail { diff: { nameStatus: string[]; stat: string; patch: string }; mergeCommand: string }
export interface ReviewResult { id: string; completed: string; filesChanged: string[]; verification: Array<{ command: string; result: string }>; risks: string[]; acceptanceSteps: string[]; createdAt: string }
export interface TaskboardSnapshot {
  service: { status: "online" | "degraded" | "offline"; storagePath: string; version: string };
  projects: ProjectSummary[]; selectedProjectId: string | null; columns: BoardColumn[]; tasks: BoardTask[]; selectedTask: TaskDetailSnapshot | null;
}
export interface SearchResult {
  taskId: string; taskKey: string; projectId: string; title: string; projectName: string; excerpt: string; lifecycleState: LifecycleState;
  priority: Priority; labels: string[]; assignee: string | null; sessionStates: string[]; dueDate: string | null;
  unreadKinds: UnreadKind[]; blockedBy: string[]; archived: boolean; visualColumnId?: string; columnName?: string; deletedAt?: string | null;
}
export interface ImportSummary { added: number; skipped: number; conflictCopies: number; remappedRelationships: number; attachmentFailures: string[] }
export interface ImportPreview { selectionId: string; confirmationToken: string; fileName: string; summary: Record<string, number> }
export interface ImpactSummary { summary: string; paths: string[]; branches: string[]; worktrees: string[]; taskCount: number; irreversible: boolean }

export interface BrowserCreateTaskInput {
  projectId: string;
  title: string;
  description: string;
  acceptanceCriteria: string[];
  priority: Priority;
  labels?: string[];
  dueDate?: string | null;
  parentTaskId?: string | null;
  sourceTaskId?: string | null;
  executionMode: "worktree" | "existing_branch" | "current_directory";
  idempotencyKey: string;
}

export interface UpdateTaskInput {
  taskId: string;
  expectedVersion: number;
  patch: Partial<Pick<BoardTask, "title" | "description" | "acceptanceCriteria" | "priority" | "labels" | "assignee" | "dueDate" | "lifecycleState" | "visualColumnId">>;
}

export interface Invalidation {
  scope: "board" | "task" | "projects" | "search" | "recycle" | "service";
  projectId?: string;
  taskId?: string;
  version: number;
}

export interface TaskboardApi {
  connect?(): Promise<void>;
  disconnect?(): void;
  subscribe?(listener: (event: Invalidation) => void, onConnectionChange?: (connected: boolean) => void): () => void;
  snapshot(projectId?: string): Promise<TaskboardSnapshot>;
  detail(taskId: string): Promise<TaskDetailSnapshot>;
  search(query: string): Promise<SearchResult[]>;
  recycleBin(): Promise<BoardTask[]>;
  moveTask(input: { taskId: string; targetColumnId: string; expectedVersion: number; targetPosition?: number }): Promise<TaskboardSnapshot>;
  moveTasks(input: { tasks: Array<{ taskId: string; expectedVersion: number }>; targetColumnId: string }): Promise<TaskboardSnapshot>;
  acceptReview(input: { taskId: string; expectedVersion: number; note: string; confirmationToken: string }): Promise<TaskboardSnapshot>;
  rejectReview(input: { taskId: string; expectedVersion: number; reason: string }): Promise<TaskboardSnapshot>;
  duplicateTask(input: { taskId: string; mode: "copy" | "subtask"; idempotencyKey: string }): Promise<TaskboardSnapshot>;
  markRead(input: { taskIds: string[] }): Promise<TaskboardSnapshot>;
  archiveTasks(input: { tasks: Array<{ taskId: string; expectedVersion: number }>; archived?: boolean }): Promise<TaskboardSnapshot>;
  exportBackup(): Promise<{ fileName: string } | { cancelled: true }>;
  prepareImport(): Promise<ImportPreview | { cancelled: true }>;
  confirmImport(input: { selectionId: string; confirmationToken: string }): Promise<ImportSummary>;
  softDelete(input: { taskId: string; expectedVersion: number }): Promise<TaskboardSnapshot>;
  restoreTask(input: { taskId: string; expectedVersion: number }): Promise<TaskboardSnapshot>;
  preparePurge(input: { taskId: string }): Promise<{ selectionId: string; confirmationToken: string; impact: ImpactSummary }>;
  prepareEmptyRecycleBin(): Promise<{ selectionId: string; confirmationToken: string; impact: ImpactSummary }>;
  confirmPurge(input: { selectionId: string; confirmationToken: string }): Promise<TaskboardSnapshot>;
  addAttachment(input: { taskId: string }): Promise<TaskDetailSnapshot | { cancelled: true }>;
  createCustomColumn(input: { projectId: string; name: string; idempotencyKey: string }): Promise<TaskboardSnapshot>;
  updateColumn(input: { columnId: string; expectedVersion: number; name?: string; hidden?: boolean; wipLimit?: number | null }): Promise<TaskboardSnapshot>;
  reorderColumn(input: { columnId: string; expectedVersion: number; targetPosition: number }): Promise<TaskboardSnapshot>;
  bindProject(input: { displayName?: string; idempotencyKey: string }): Promise<TaskboardSnapshot | { cancelled: true }>;
  createTask(input: BrowserCreateTaskInput): Promise<TaskboardSnapshot>;
  updateTask(input: UpdateTaskInput): Promise<TaskboardSnapshot>;
}
