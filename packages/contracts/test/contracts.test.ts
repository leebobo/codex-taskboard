import { describe, expect, it } from "vitest";

import {
  createTaskInputSchema,
  importBackupInputSchema,
  updateTaskInputSchema
} from "../src/index.js";

describe("MCP contracts", () => {
  it("requires public session context and idempotency for task creation", () => {
    expect(createTaskInputSchema.safeParse({ title: "Task" }).success).toBe(false);
    expect(createTaskInputSchema.safeParse({
      title: "Task",
      description: "Description",
      sessionId: "session-1",
      cwd: "D:/demo",
      idempotencyKey: "idem-1"
    }).success).toBe(true);
  });

  it("requires an optimistic version for task mutation", () => {
    expect(updateTaskInputSchema.safeParse({ taskId: "task-1", patch: { title: "Next" } }).success)
      .toBe(false);
  });

  it("requires explicit user confirmation for incremental import", () => {
    expect(importBackupInputSchema.safeParse({ archivePath: "backup.zip" }).success).toBe(false);
    expect(importBackupInputSchema.safeParse({
      archivePath: "backup.zip",
      confirmationToken: "confirm-1"
    }).success).toBe(true);
  });
});
