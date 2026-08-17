import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openDatabase, type DatabaseHandle } from "../../db/src/index.js";
import { TaskboardApplication, type OperationContext } from "../../application/src/index.js";
import {
  AUTOMATION_TOOL_DEFINITIONS,
  TaskboardService,
  callAutomationTool
} from "../src/index.js";

type AutomationService = {
  bindProject(input: Parameters<TaskboardService["bindProject"]>[0]): ReturnType<TaskboardService["bindProject"]>;
  createTask(input: Parameters<TaskboardService["createTask"]>[0]): ReturnType<TaskboardService["createTask"]>;
  startTask(input: Parameters<TaskboardService["startTask"]>[0]): ReturnType<TaskboardService["startTask"]>;
  updateProgress(input: Parameters<TaskboardService["updateProgress"]>[0]): ReturnType<TaskboardService["updateProgress"]>;
  submitReview(input: Parameters<TaskboardService["submitReview"]>[0]): ReturnType<TaskboardService["submitReview"]>;
};

function mcpContext(input: { sessionId?: string; cwd?: string }): OperationContext {
  if (!input.sessionId || !input.cwd) throw new Error("TEST_SESSION_CONTEXT_REQUIRED");
  return { actor: "codex", source: "mcp", session: { sessionId: input.sessionId, cwd: input.cwd } };
}

function withMcpContext(service: TaskboardService): AutomationService {
  return {
    bindProject: (input) => service.bindProject(input, mcpContext(input)),
    createTask: (input) => service.createTask(input, mcpContext(input)),
    startTask: (input) => service.startTask(input, mcpContext(input)),
    updateProgress: (input) => service.updateProgress(input, mcpContext(input)),
    submitReview: (input) => service.submitReview(input, mcpContext(input)),
  };
}

describe("Taskboard MCP workflow", () => {
  let database: DatabaseHandle;
  let application: TaskboardApplication;
  let service: AutomationService;
  let taskboard: TaskboardService;

  beforeEach(() => {
    database = openDatabase({ databasePath: ":memory:" });
    taskboard = new TaskboardService(database, {
      detectProjectType: async (path) => path.endsWith("directory") ? "directory" : "git"
    });
    application = new TaskboardApplication({
      database,
      storagePath: ":memory:",
      attachmentRoot: "D:/attachments",
      chooseFile: async () => null,
    });
    service = withMcpContext(taskboard);
  });

  afterEach(() => database.close());

  it("requires project binding before task creation", async () => {
    await expect(callAutomationTool(application, "taskboard_create_task", {
      title: "Add search",
      description: "Implement global search",
      acceptanceCriteria: [],
      priority: "medium",
      idempotencyKey: "create-1",
      sessionId: "thread-1",
      cwd: "D:/unbound"
    })).rejects.toMatchObject({ code: "PROJECT_BINDING_REQUIRED" });
  });

  it("creates a task from the calling session and binds the matching project", async () => {
    const projectPath = process.cwd();
    await callAutomationTool(application, "taskboard_bind_project", {
      projectPath,
      displayName: "Demo",
      idempotencyKey: "bind-1",
      sessionId: "thread-1",
      cwd: projectPath,
    });
    const result = await callAutomationTool(application, "taskboard_create_task", {
      title: "Add search",
      description: "Implement global search",
      acceptanceCriteria: ["Keyboard path works"],
      priority: "medium",
      idempotencyKey: "create-1",
      sessionId: "thread-1",
      cwd: projectPath,
    });
    const replay = await callAutomationTool(application, "taskboard_create_task", {
      title: "Ignored retry payload",
      description: "Retry",
      acceptanceCriteria: [],
      priority: "high",
      idempotencyKey: "create-1",
      sessionId: "thread-1",
      cwd: projectPath,
    });

    expect(result.task.projectId).toBe(result.project.id);
    expect(result.task.sessionIds).toContain("thread-1");
    expect(replay.task.id).toBe(result.task.id);
  });

  it("starts a non-Git task in its registered directory and records progress", async () => {
    await service.bindProject({
      projectPath: "D:/plain-directory",
      displayName: "Plain",
      idempotencyKey: "bind-1",
      sessionId: "thread-1",
      cwd: "D:/plain-directory"
    });
    const created = await service.createTask({
      title: "Write docs",
      description: "",
      acceptanceCriteria: [],
      priority: "low",
      idempotencyKey: "create-1",
      sessionId: "thread-1",
      cwd: "D:/plain-directory"
    });
    const started = await service.startTask({
      taskId: created.task.id,
      expectedVersion: created.task.version,
      sessionId: "thread-1",
      cwd: "D:/plain-directory",
      idempotencyKey: "start-1"
    });
    const progress = await service.updateProgress({
      taskId: started.task.id,
      expectedVersion: started.task.version,
      sessionId: "thread-1",
      cwd: "D:/plain-directory",
      summary: "Draft complete",
      state: "active",
      idempotencyKey: "progress-1"
    });

    expect(started.task.lifecycleState).toBe("in_progress");
    expect(started.task.executionMode).toBe("current_directory");
    expect(progress.session.summary).toBe("Draft complete");
  });

  it("replays asynchronous bind and start operations as complete results", async () => {
    const input = {
      projectPath: "D:/plain-directory",
      displayName: "Plain",
      idempotencyKey: "bind-async",
      sessionId: "thread-1",
      cwd: "D:/plain-directory"
    };
    const firstBind = await service.bindProject(input);
    const replayBind = await service.bindProject(input);
    expect(replayBind.project.id).toBe(firstBind.project.id);

    const created = await service.createTask({
      title: "Task",
      description: "",
      acceptanceCriteria: [],
      priority: "medium",
      idempotencyKey: "create-async",
      sessionId: "thread-1",
      cwd: "D:/plain-directory"
    });
    const startInput = {
      taskId: created.task.id,
      expectedVersion: created.task.version,
      sessionId: "thread-1",
      cwd: "D:/plain-directory",
      idempotencyKey: "start-async"
    };
    const firstStart = await service.startTask(startInput);
    const replayStart = await service.startTask(startInput);
    expect(replayStart.task.id).toBe(firstStart.task.id);
    expect(replayStart.task.lifecycleState).toBe("in_progress");
  });

  it("rejects incomplete review evidence with a stable error", async () => {
    const task = await makeInProgressTask(service);
    await expect(callAutomationTool(application, "taskboard_submit_review", {
      taskId: task.id,
      expectedVersion: task.version,
      sessionId: "thread-1",
      cwd: "D:/plain-directory",
      idempotencyKey: "review-1",
      evidence: {
        completed: "",
        filesChanged: [],
        verification: [],
        risks: [],
        acceptanceSteps: []
      }
    })).rejects.toMatchObject({ code: "REVIEW_EVIDENCE_INCOMPLETE" });
  });

  it("submits complete evidence to review and creates an unread reminder", async () => {
    const task = await makeInProgressTask(service);
    const result = await service.submitReview({
      taskId: task.id,
      expectedVersion: task.version,
      sessionId: "thread-1",
      cwd: "D:/plain-directory",
      idempotencyKey: "review-1",
      evidence: {
        completed: "Implemented docs",
        filesChanged: ["README.md"],
        verification: [{ command: "npm test", result: "passed" }],
        risks: ["None identified"],
        acceptanceSteps: ["Open README"]
      }
    });

    expect(result.task.lifecycleState).toBe("in_review");
    expect(result.task.unreadKinds).toContain("review_requested");
  });

  it("updates session state, appends comments, and requests attention", async () => {
    const task = await makeInProgressTask(service);
    const session = await callAutomationTool(application, "taskboard_update_session", {
      taskId: task.id,
      expectedVersion: task.version,
      sessionId: "thread-1",
      cwd: "D:/plain-directory",
      purpose: "review",
      state: "waiting_permission",
      summary: "Waiting for permission to run the release check.",
      idempotencyKey: "session-1"
    });
    const comment = await callAutomationTool(application, "taskboard_add_comment", {
      taskId: task.id,
      sessionId: "thread-1",
      cwd: "D:/plain-directory",
      body: "The release command needs network access.",
      idempotencyKey: "comment-1"
    });
    const attention = await callAutomationTool(application, "taskboard_request_attention", {
      taskId: task.id,
      expectedVersion: task.version,
      sessionId: "thread-1",
      cwd: "D:/plain-directory",
      kind: "permission_required",
      message: "Permission is required to continue.",
      idempotencyKey: "attention-1"
    });

    expect(session.session.purpose).toBe("review");
    expect(comment.comment.body).toContain("network access");
    expect(attention.task.unreadKinds).toContain("permission_required");
  });

  it("publishes the complete non-destructive automation tool contract", () => {
    expect(AUTOMATION_TOOL_DEFINITIONS.map((tool) => tool.name)).toEqual([
      "taskboard_bind_project",
      "taskboard_create_task",
      "taskboard_get_task_context",
      "taskboard_start_task",
      "taskboard_update_progress",
      "taskboard_update_session",
      "taskboard_add_comment",
      "taskboard_submit_review",
      "taskboard_request_attention",
      "open_taskboard"
    ]);
  });

  it("keeps MCP results equivalent to the application service", async () => {
    const projectPath = process.cwd();
    await application.tasks.bindProject({
      projectPath,
      idempotencyKey: "bind-parity",
    }, { actor: "codex", source: "mcp", session: { sessionId: "s1", cwd: projectPath } });

    const result = await callAutomationTool(application, "taskboard_create_task", {
      sessionId: "s1",
      cwd: projectPath,
      title: "MCP parity",
      description: "Compatibility path",
      acceptanceCriteria: [],
      priority: "medium",
      idempotencyKey: "create-parity",
    });

    expect(result.task.key).toBe(application.tasks.getTask(result.task.id)?.key);
  });

  it("does not expose automatic completion, purge, cleanup, discard, or import tools", () => {
    const names = AUTOMATION_TOOL_DEFINITIONS.map((tool) => tool.name);
    expect(names).not.toContain("taskboard_accept_task");
    expect(names.some((name) => /purge|cleanup|discard|import/.test(name))).toBe(false);
  });
});

async function makeInProgressTask(service: AutomationService) {
  await service.bindProject({
    projectPath: "D:/plain-directory",
    displayName: "Plain",
    idempotencyKey: "bind-1",
    sessionId: "thread-1",
    cwd: "D:/plain-directory"
  });
  const created = await service.createTask({
    title: "Write docs",
    description: "",
    acceptanceCriteria: [],
    priority: "medium",
    idempotencyKey: "create-1",
    sessionId: "thread-1",
    cwd: "D:/plain-directory"
  });
  return (await service.startTask({
    taskId: created.task.id,
    expectedVersion: created.task.version,
    sessionId: "thread-1",
    cwd: "D:/plain-directory",
    idempotencyKey: "start-1"
  })).task;
}
