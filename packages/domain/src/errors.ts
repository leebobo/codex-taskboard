export type DomainErrorCode =
  | "INVALID_TRANSITION"
  | "PROJECT_BINDING_REQUIRED"
  | "REJECTION_REASON_REQUIRED"
  | "REVIEW_EVIDENCE_INCOMPLETE"
  | "TASK_NOT_FOUND"
  | "TITLE_REQUIRED"
  | "USER_ACCEPTANCE_REQUIRED"
  | "VERSION_CONFLICT"
  | "WORKTREE_WRITE_LOCKED"
  | "GIT_PREFLIGHT_FAILED"
  | "GIT_BRANCH_COLLISION"
  | "WORKTREE_PERMISSION_DENIED";

export class DomainError extends Error {
  constructor(
    public readonly code: DomainErrorCode,
    message: string,
    public readonly details: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = "DomainError";
  }
}
