export interface BackupProject {
  id: string;
  name: string;
  path: string;
  type: "git" | "directory";
  version: number;
  defaultBranch?: string | null;
  worktreeBasePath?: string | null;
  archived?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface BackupColumn {
  id: string;
  projectId: string;
  name: string;
  semanticType: "todo" | "in_progress" | "in_review" | "done" | "custom";
  order: number;
  version: number;
  hidden?: boolean;
  colorToken?: string;
  wipLimit?: number | null;
}

export interface BackupTask {
  id: string;
  projectId: string;
  columnId: string;
  visualColumnId: string;
  order?: number;
  parentTaskId: string | null;
  sourceTaskId: string | null;
  title: string;
  key?: string;
  description?: string;
  acceptanceCriteria?: string[];
  lifecycleState?: "todo" | "in_progress" | "in_review" | "done";
  priority?: "low" | "medium" | "high" | "urgent";
  labels?: string[];
  assignee?: string | null;
  dueDate?: string | null;
  dependencies: string[];
  blockedBy: string[];
  executionMode?: "worktree" | "existing_branch" | "current_directory";
  branch?: string | null;
  worktreePath?: string | null;
  unreadKinds?: string[];
  archived?: boolean;
  deletedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  completedAt?: string | null;
  version: number;
}

export interface BackupComment {
  id: string;
  taskId: string;
  body: string;
  version: number;
  author?: "user" | "codex" | "system";
  createdAt?: string;
}

export interface BackupAttachment {
  id: string;
  taskId: string;
  name: string;
  checksum: string;
  size: number;
  version: number;
  managedPath?: string;
  mimeType?: string;
  createdAt?: string;
  sourceAttachmentId?: string;
}

export interface BackupSession {
  id: string;
  taskId: string;
  sessionId: string;
  version: number;
  cwd?: string;
  purpose?: string;
  accessMode?: "writable" | "read_only";
  state?: string;
  summary?: string;
  lastReportedAt?: string;
  active?: boolean;
}

export interface BackupExecutionResult {
  id: string;
  taskId: string;
  sessionId: string;
  version: number;
  evidence?: Record<string, unknown>;
  createdAt?: string;
}

export interface BackupAuditEvent {
  id: string;
  entityType: string;
  entityId: string;
  operation?: string;
  actor?: string;
  source?: string;
  previous?: Record<string, unknown> | null;
  next?: Record<string, unknown> | null;
  correlationId?: string;
  idempotencyKey?: string | null;
  timestamp?: string;
}

export interface BackupData {
  projects: BackupProject[];
  columns: BackupColumn[];
  tasks: BackupTask[];
  comments: BackupComment[];
  attachments: BackupAttachment[];
  sessions: BackupSession[];
  executionResults: BackupExecutionResult[];
  auditEvents: BackupAuditEvent[];
}

export interface ImportReport {
  added: Record<"projects" | "columns" | "tasks" | "comments" | "attachments" | "sessions" | "executionResults" | "auditEvents", number>;
  skipped: Record<"projects" | "columns" | "tasks" | "comments" | "attachments" | "sessions" | "executionResults" | "auditEvents", number>;
  conflictCopies: { projects: number; tasks: number };
  remappedRelationships: number;
  attachmentFailures: string[];
}
