import type { ReviewEvidence } from "./entities.js";

export interface ValidationIssue {
  code: string;
  field: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationIssue[];
}

function nonEmpty(value: string): boolean {
  return value.trim().length > 0;
}

export function validateTaskInput(input: { title: string; projectId: string }): ValidationResult {
  const errors: ValidationIssue[] = [];
  if (!nonEmpty(input.title)) {
    errors.push({ code: "TITLE_REQUIRED", field: "title", message: "Task title is required." });
  }
  if (!nonEmpty(input.projectId)) {
    errors.push({
      code: "PROJECT_BINDING_REQUIRED",
      field: "projectId",
      message: "A task must be bound to a project."
    });
  }
  return { valid: errors.length === 0, errors };
}

export function validateReviewEvidence(evidence: ReviewEvidence): ValidationResult {
  const errors: ValidationIssue[] = [];
  if (!nonEmpty(evidence.completed)) {
    errors.push({ code: "REQUIRED", field: "completed", message: "Completed work is required." });
  }
  if (evidence.filesChanged.length === 0 || evidence.filesChanged.some((value) => !nonEmpty(value))) {
    errors.push({ code: "REQUIRED", field: "filesChanged", message: "Changed files are required." });
  }
  if (
    evidence.verification.length === 0 ||
    evidence.verification.some((item) => !nonEmpty(item.command) || !nonEmpty(item.result))
  ) {
    errors.push({ code: "REQUIRED", field: "verification", message: "Verification results are required." });
  }
  if (evidence.risks.length === 0 || evidence.risks.some((value) => !nonEmpty(value))) {
    errors.push({ code: "REQUIRED", field: "risks", message: "Risks are required; use 'None identified' when appropriate." });
  }
  if (evidence.acceptanceSteps.length === 0 || evidence.acceptanceSteps.some((value) => !nonEmpty(value))) {
    errors.push({ code: "REQUIRED", field: "acceptanceSteps", message: "Acceptance steps are required." });
  }
  return { valid: errors.length === 0, errors };
}
