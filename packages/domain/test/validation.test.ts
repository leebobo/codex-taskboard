import { describe, expect, it } from "vitest";

import {
  createAuditEvent,
  validateReviewEvidence,
  validateTaskInput
} from "../src/index.js";

describe("domain validation", () => {
  it("rejects an unbound or untitled task", () => {
    const result = validateTaskInput({ title: " ", projectId: "" });
    expect(result.valid).toBe(false);
    expect(result.errors.map((error) => error.code)).toEqual([
      "TITLE_REQUIRED",
      "PROJECT_BINDING_REQUIRED"
    ]);
  });

  it("identifies every missing review evidence group", () => {
    const result = validateReviewEvidence({
      completed: "done",
      filesChanged: [],
      verification: [],
      risks: [],
      acceptanceSteps: []
    });

    expect(result.errors.map((error) => error.field)).toEqual([
      "filesChanged",
      "verification",
      "risks",
      "acceptanceSteps"
    ]);
  });

  it("creates deterministic audit records from an injected clock and id", () => {
    const event = createAuditEvent({
      id: "audit-1",
      entityType: "task",
      entityId: "task-1",
      operation: "transition",
      actor: "codex",
      source: "mcp",
      previous: { lifecycleState: "todo" },
      next: { lifecycleState: "in_progress" },
      correlationId: "corr-1",
      idempotencyKey: "idem-1",
      now: () => new Date("2026-08-14T00:00:00.000Z")
    });

    expect(event).toMatchObject({
      id: "audit-1",
      timestamp: "2026-08-14T00:00:00.000Z",
      correlationId: "corr-1",
      idempotencyKey: "idem-1"
    });
  });
});
