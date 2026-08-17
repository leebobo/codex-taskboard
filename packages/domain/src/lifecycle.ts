import type { Column, LifecycleState, ReviewEvidence, Task } from "./entities.js";
import { DomainError } from "./errors.js";
import { validateReviewEvidence } from "./validation.js";

export interface TransitionInput {
  task: Task;
  target: LifecycleState;
  actor: "user" | "codex" | "system";
  source: "manual" | "mcp" | "acceptance" | "rejection" | "system";
  reviewEvidence?: ReviewEvidence;
  acceptance?: { note: string };
  rejectionReason?: string;
  targetColumnId?: string;
  now?: () => Date;
}

export interface TransitionResult {
  task: Task;
  reviewEvidence?: ReviewEvidence;
  acceptance?: { note: string };
  rejectionReason?: string;
}

const ALLOWED_TRANSITIONS: Record<LifecycleState, LifecycleState[]> = {
  todo: ["in_progress"],
  in_progress: ["todo", "in_review"],
  in_review: ["in_progress", "done"],
  done: ["in_progress"]
};

export function transitionTask(input: TransitionInput): TransitionResult {
  if (!ALLOWED_TRANSITIONS[input.task.lifecycleState].includes(input.target)) {
    throw new DomainError(
      "INVALID_TRANSITION",
      `Cannot transition ${input.task.lifecycleState} to ${input.target}.`,
      { current: input.task.lifecycleState, target: input.target }
    );
  }

  if (input.target === "in_review") {
    const validation = input.reviewEvidence
      ? validateReviewEvidence(input.reviewEvidence)
      : { valid: false, errors: [{ field: "reviewEvidence" }] };
    if (!validation.valid) {
      throw new DomainError(
        "REVIEW_EVIDENCE_INCOMPLETE",
        "All five review evidence groups are required.",
        { errors: validation.errors }
      );
    }
  }

  if (input.target === "done" && (
    input.actor !== "user" ||
    input.source !== "acceptance" ||
    !input.acceptance?.note.trim()
  )) {
    throw new DomainError(
      "USER_ACCEPTANCE_REQUIRED",
      "Only explicit user acceptance can complete a task."
    );
  }

  if (
    input.task.lifecycleState === "in_review" &&
    input.target === "in_progress" &&
    (input.source !== "rejection" || !input.rejectionReason?.trim())
  ) {
    throw new DomainError(
      "REJECTION_REASON_REQUIRED",
      "A rejection reason is required before returning work to progress."
    );
  }

  const timestamp = (input.now ?? (() => new Date()))().toISOString();
  return {
    task: {
      ...input.task,
      lifecycleState: input.target,
      columnId: input.targetColumnId ?? input.task.columnId,
      visualColumnId: input.targetColumnId ?? input.task.visualColumnId,
      updatedAt: timestamp,
      completedAt: input.target === "done" ? timestamp : null,
      version: input.task.version + 1
    },
    ...(input.reviewEvidence ? { reviewEvidence: input.reviewEvidence } : {}),
    ...(input.acceptance ? { acceptance: input.acceptance } : {}),
    ...(input.rejectionReason ? { rejectionReason: input.rejectionReason.trim() } : {})
  };
}

export function moveTaskToColumn(task: Task, column: Column): Task {
  if (column.projectId !== task.projectId) {
    throw new DomainError("INVALID_TRANSITION", "Tasks cannot move across projects by changing columns.");
  }
  if (column.semanticType !== "custom" && column.semanticType !== task.lifecycleState) {
    throw new DomainError(
      "INVALID_TRANSITION",
      "System-column moves must use the lifecycle transition gate.",
      { target: column.semanticType }
    );
  }
  return {
    ...task,
    columnId: column.id,
    visualColumnId: column.id,
    version: task.version + 1
  };
}
