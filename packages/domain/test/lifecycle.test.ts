import { describe, expect, it } from "vitest";

import {
  DomainError,
  moveTaskToColumn,
  transitionTask,
  type ReviewEvidence,
  type Task
} from "../src/index.js";

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    key: "DEMO-1",
    projectId: "project-1",
    columnId: "column-todo",
    visualColumnId: "column-todo",
    title: "Add search",
    description: "Search across tasks",
    acceptanceCriteria: ["Keyboard path works"],
    lifecycleState: "todo",
    priority: "medium",
    labels: [],
    dependencies: [],
    blockedBy: [],
    executionMode: "worktree",
    sessionIds: [],
    unreadKinds: [],
    archived: false,
    deletedAt: null,
    createdAt: "2026-08-14T00:00:00.000Z",
    updatedAt: "2026-08-14T00:00:00.000Z",
    completedAt: null,
    version: 1,
    ...overrides
  };
}

function completeEvidence(): ReviewEvidence {
  return {
    completed: "Implemented task search",
    filesChanged: ["src/search.ts"],
    verification: [{ command: "npm test", result: "passed" }],
    risks: ["Large boards may require paging"],
    acceptanceSteps: ["Search for a known task"]
  };
}

describe("task lifecycle", () => {
  it("rejects review without all required evidence", () => {
    expect(() => transitionTask({
      task: task({ lifecycleState: "in_progress" }),
      target: "in_review",
      actor: "codex",
      source: "mcp",
      reviewEvidence: {
        completed: "",
        filesChanged: [],
        verification: [],
        risks: [],
        acceptanceSteps: []
      }
    })).toThrowError(expect.objectContaining({ code: "REVIEW_EVIDENCE_INCOMPLETE" }));
  });

  it("moves to review when all five evidence groups are present", () => {
    const result = transitionTask({
      task: task({ lifecycleState: "in_progress" }),
      target: "in_review",
      actor: "codex",
      source: "mcp",
      reviewEvidence: completeEvidence()
    });

    expect(result.task.lifecycleState).toBe("in_review");
    expect(result.reviewEvidence).toEqual(completeEvidence());
  });

  it("never lets a move complete a task", () => {
    expect(() => transitionTask({
      task: task({ lifecycleState: "in_review" }),
      target: "done",
      actor: "user",
      source: "manual"
    })).toThrowError(expect.objectContaining({ code: "USER_ACCEPTANCE_REQUIRED" }));
  });

  it("requires explicit user acceptance to complete", () => {
    const result = transitionTask({
      task: task({ lifecycleState: "in_review" }),
      target: "done",
      actor: "user",
      source: "acceptance",
      acceptance: { note: "Verified keyboard and search behavior" }
    });

    expect(result.task.lifecycleState).toBe("done");
    expect(result.task.completedAt).not.toBeNull();
  });

  it("requires a rejection reason and returns review work to progress", () => {
    const underReview = task({ lifecycleState: "in_review" });
    expect(() => transitionTask({
      task: underReview,
      target: "in_progress",
      actor: "user",
      source: "rejection",
      rejectionReason: " "
    })).toThrowError(DomainError);

    const result = transitionTask({
      task: underReview,
      target: "in_progress",
      actor: "user",
      source: "rejection",
      rejectionReason: "Missing keyboard path"
    });
    expect(result.task.lifecycleState).toBe("in_progress");
  });

  it("keeps lifecycle state when moving into a custom column", () => {
    const moved = moveTaskToColumn(task({ lifecycleState: "in_progress" }), {
      id: "column-blocked",
      projectId: "project-1",
      name: "Blocked",
      semanticType: "custom",
      order: 3,
      hidden: false,
      colorToken: "red",
      wipLimit: null,
      version: 1
    });

    expect(moved.visualColumnId).toBe("column-blocked");
    expect(moved.lifecycleState).toBe("in_progress");
  });
});
