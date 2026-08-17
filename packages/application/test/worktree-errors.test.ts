import { afterEach, describe, expect, it } from "vitest";

import { AuditRepository, openDatabase, TaskRepository, type DatabaseHandle } from "../../db/src/index.js";
import { TaskboardService } from "../src/index.js";

const projectPath = "D:/repo";
const browser = { actor: "user", source: "browser" } as const;
const codex = {
  actor: "codex",
  source: "cli",
  session: { sessionId: "session-1", cwd: projectPath },
} as const;

describe("worktree creation errors", () => {
  let database: DatabaseHandle | undefined;

  afterEach(() => {
    database?.close();
    database = undefined;
  });

  it.each(["EPERM", "EACCES"] as const)("preserves %s as a specific worktree permission error", async (code) => {
    database = openDatabase({ databasePath: ":memory:" });
    const service = new TaskboardService(database, {
      detectProjectType: async () => "git",
      createWorktree: async (input) => {
        throw Object.assign(new Error(code + ": access denied, mkdir '" + input.destinationPath + "'"), {
          code,
          path: input.destinationPath,
          syscall: "mkdir",
        });
      },
    });
    const audit = new AuditRepository(database);
    const tasks = new TaskRepository(database);
    const bound = await service.bindProject({
      projectPath,
      displayName: "Plugs",
      idempotencyKey: "bind",
    }, browser);
    const created = await service.createTask({
      projectId: bound.project.id,
      title: "Permission task",
      description: "",
      acceptanceCriteria: [],
      priority: "medium",
      labels: [],
      dueDate: null,
      executionMode: "worktree",
      parentTaskId: null,
      sourceTaskId: null,
      idempotencyKey: "create",
    }, codex);

    await expect(service.startTask({
      taskId: created.task.id,
      expectedVersion: created.task.version,
      idempotencyKey: "start",
    }, codex)).rejects.toMatchObject({
      code: "WORKTREE_PERMISSION_DENIED",
      message: "Taskboard runtime cannot write the task worktree destination.",
      details: {
        branch: "task/plugs-1",
        destinationPath: "D:\\.codex-taskboard-worktrees\\PLUGS-1",
        operation: "mkdir",
        taskId: created.task.id,
        taskKey: "PLUGS-1",
      },
    });
    expect(tasks.get(created.task.id)).toMatchObject({
      lifecycleState: "todo",
      branch: null,
      worktreePath: null,
      version: created.task.version,
    });
    expect(audit.listForEntity("task", created.task.id).map((event) => event.operation)).not.toContain("task.started");
  });
});
