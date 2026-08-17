export type LifecycleState = "todo" | "in_progress" | "in_review" | "done";
export type ColumnSemanticType = LifecycleState | "custom";
export type Priority = "low" | "medium" | "high" | "urgent";
export type ExecutionMode = "worktree" | "existing_branch" | "current_directory";
export type SessionPurpose = "implementation" | "review" | "repair" | "acceptance" | "other";
export type SessionAccessMode = "writable" | "read_only";
export type SessionState = "active" | "waiting_input" | "waiting_permission" | "failed" | "complete" | "unknown";
export type UnreadKind = "review_requested" | "input_required" | "permission_required" | "execution_failed" | "stale";

export interface VersionedEntity {
  id: string;
  version: number;
}

export interface Project extends VersionedEntity {
  name: string;
  path: string;
  type: "git" | "directory";
  defaultBranch: string | null;
  worktreeBasePath: string | null;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Column extends VersionedEntity {
  projectId: string;
  name: string;
  semanticType: ColumnSemanticType;
  order: number;
  hidden: boolean;
  colorToken: string;
  wipLimit: number | null;
}

export interface Task extends VersionedEntity {
  key: string;
  projectId: string;
  columnId: string;
  visualColumnId: string;
  order?: number;
  parentTaskId?: string | null;
  sourceTaskId?: string | null;
  title: string;
  description: string;
  acceptanceCriteria: string[];
  lifecycleState: LifecycleState;
  priority: Priority;
  labels: string[];
  assignee?: string | null;
  dueDate?: string | null;
  dependencies: string[];
  blockedBy: string[];
  executionMode: ExecutionMode;
  branch?: string | null;
  worktreePath?: string | null;
  sessionIds: string[];
  unreadKinds: UnreadKind[];
  archived: boolean;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface SessionAssociation extends VersionedEntity {
  taskId: string;
  sessionId: string;
  cwd: string;
  purpose: SessionPurpose;
  accessMode: SessionAccessMode;
  state: SessionState;
  summary: string;
  lastReportedAt: string;
  active: boolean;
}

export interface Comment extends VersionedEntity {
  taskId: string;
  author: "user" | "codex" | "system";
  body: string;
  createdAt: string;
}

export interface Attachment extends VersionedEntity {
  taskId: string;
  name: string;
  managedPath: string;
  mimeType: string;
  size: number;
  checksum: string;
  createdAt: string;
}

export interface VerificationResult {
  command: string;
  result: string;
}

export interface ReviewEvidence {
  completed: string;
  filesChanged: string[];
  verification: VerificationResult[];
  risks: string[];
  acceptanceSteps: string[];
}

export interface ExecutionResult extends VersionedEntity {
  taskId: string;
  sessionId: string;
  evidence: ReviewEvidence;
  createdAt: string;
}
