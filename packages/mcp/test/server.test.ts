import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TaskboardApplication } from "../../application/src/index.js";
import { openDatabase, ProjectRepository, TaskRepository, type DatabaseHandle } from "../../db/src/index.js";
import * as taskboardMcp from "../src/index.js";
import { reportTaskboardSignalError, runTaskboardServerLifecycle } from "../src/lifecycle.js";
import { createTaskboardMcpServer, TASKBOARD_UI_URI } from "../src/index.js";

// @ts-expect-error Lifecycle dependency injection is internal to the MCP entrypoint.
type InternalLifecycleDependencies = import("../src/index.js").TaskboardServerLifecycleDependencies<{ close(): void }>;

describe("Taskboard MCP server", () => {
  let database: DatabaseHandle | undefined;

  afterEach(() => {
    database?.close();
    database = undefined;
  });

  it("negotiates MCP, exposes tools, and serves the offline app resource", async () => {
    database = openDatabase({ databasePath: ":memory:" });
    const application = new TaskboardApplication({
      database,
      storagePath: ":memory:",
      attachmentRoot: "D:/attachments",
      chooseFile: async () => null,
    });
    const server = createTaskboardMcpServer({ application, uiHtml: "<!doctype html><title>Taskboard fixture</title>" });
    const client = new Client({ name: "taskboard-test", version: "1.0.0" }, { capabilities: {} });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const tools = await client.listTools();
    const resource = await client.readResource({ uri: TASKBOARD_UI_URI });
    const opened = await client.callTool({ name: "open_taskboard", arguments: {} });

    expect(tools.tools.map((tool) => tool.name)).toContain("taskboard_create_task");
    expect(tools.tools.map((tool) => tool.name)).toContain("open_taskboard");
    expect(tools.tools.find((tool) => tool.name === "open_taskboard")?._meta)
      .toMatchObject({ ui: { resourceUri: TASKBOARD_UI_URI } });
    expect(tools.tools.find((tool) => tool.name === "taskboard_create_task")?.inputSchema)
      .toMatchObject({ required: expect.arrayContaining(["sessionId", "cwd", "title", "description", "idempotencyKey"]) });
    expect(tools.tools.find((tool) => tool.name === "taskboard_ui_snapshot")?.annotations)
      .toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(tools.tools.find((tool) => tool.name === "taskboard_ui_confirm_purge")?.annotations)
      .toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(resource.contents[0]).toMatchObject({
      uri: TASKBOARD_UI_URI,
      mimeType: "text/html;profile=mcp-app",
      text: expect.stringContaining("Taskboard fixture")
    });
    expect(opened.isError).not.toBe(true);

    await Promise.all([client.close(), server.close()]);
  });

  it("passes user MCP provenance to every mutating app-only tool", async () => {
    const board = {
      detail: vi.fn(async (taskId: string) => ({ taskId })),
      moveTask: vi.fn(async () => ({})),
      moveTasks: vi.fn(async () => ({})),
      acceptReview: vi.fn(async () => ({})),
      rejectReview: vi.fn(async () => ({})),
      duplicateTask: vi.fn(async () => ({})),
      markRead: vi.fn(async () => ({})),
      archiveTasks: vi.fn(async () => ({})),
      softDelete: vi.fn(async () => ({})),
      restoreTask: vi.fn(async () => ({})),
      confirmPurge: vi.fn(async () => ({})),
      createCustomColumn: vi.fn(async () => ({})),
      updateColumn: vi.fn(async () => ({})),
      reorderColumn: vi.fn(async () => ({})),
    };
    const backups = {
      exportBackup: vi.fn(async () => ({ cancelled: true as const })),
      prepareImport: vi.fn(async () => ({ cancelled: true as const })),
      confirmImport: vi.fn(async () => ({})),
    };
    const attachments = {
      add: vi.fn(async () => ({ attachment: { id: "attachment-1" } })),
    };
    const application = {
      tasks: {},
      board,
      backups,
      attachments,
    } as unknown as TaskboardApplication;
    const server = createTaskboardMcpServer({ application, uiHtml: "<!doctype html>" });
    const client = new Client({ name: "taskboard-audit-test", version: "1.0.0" }, { capabilities: {} });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const context = { actor: "user", source: "mcp" };
    const calls = [
      { name: "taskboard_ui_move_task", input: { taskId: "task-1", targetColumnId: "column-1", expectedVersion: 1 }, verify: () => expect(board.moveTask).toHaveBeenCalledWith({ taskId: "task-1", targetColumnId: "column-1", expectedVersion: 1 }, context) },
      { name: "taskboard_ui_move_tasks", input: { tasks: [{ taskId: "task-1", expectedVersion: 1 }], targetColumnId: "column-1" }, verify: () => expect(board.moveTasks).toHaveBeenCalledWith({ tasks: [{ taskId: "task-1", expectedVersion: 1 }], targetColumnId: "column-1" }, context) },
      { name: "taskboard_ui_accept_review", input: { taskId: "task-1", expectedVersion: 1, note: "Accepted", confirmationToken: "ACCEPT TASK-1" }, verify: () => expect(board.acceptReview).toHaveBeenCalledWith({ taskId: "task-1", expectedVersion: 1, note: "Accepted", confirmationToken: "ACCEPT TASK-1" }, context) },
      { name: "taskboard_ui_reject_review", input: { taskId: "task-1", expectedVersion: 1, reason: "More work" }, verify: () => expect(board.rejectReview).toHaveBeenCalledWith({ taskId: "task-1", expectedVersion: 1, reason: "More work" }, context) },
      { name: "taskboard_ui_duplicate_task", input: { taskId: "task-1", mode: "copy", idempotencyKey: "copy-1" }, verify: () => expect(board.duplicateTask).toHaveBeenCalledWith({ taskId: "task-1", mode: "copy", idempotencyKey: "copy-1" }, context) },
      { name: "taskboard_ui_mark_read", input: { taskIds: ["task-1"] }, verify: () => expect(board.markRead).toHaveBeenCalledWith({ taskIds: ["task-1"] }, context) },
      { name: "taskboard_ui_archive_tasks", input: { tasks: [{ taskId: "task-1", expectedVersion: 1 }], archived: true }, verify: () => expect(board.archiveTasks).toHaveBeenCalledWith({ tasks: [{ taskId: "task-1", expectedVersion: 1 }], archived: true }, context) },
      { name: "taskboard_ui_soft_delete", input: { taskId: "task-1", expectedVersion: 1 }, verify: () => expect(board.softDelete).toHaveBeenCalledWith({ taskId: "task-1", expectedVersion: 1 }, context) },
      { name: "taskboard_ui_restore_task", input: { taskId: "task-1", expectedVersion: 1 }, verify: () => expect(board.restoreTask).toHaveBeenCalledWith({ taskId: "task-1", expectedVersion: 1 }, context) },
      { name: "taskboard_ui_confirm_purge", input: { selectionId: "selection-1", confirmationToken: "DELETE TASK-1" }, verify: () => expect(board.confirmPurge).toHaveBeenCalledWith({ selectionId: "selection-1", confirmationToken: "DELETE TASK-1" }, context) },
      { name: "taskboard_ui_export_backup", input: {}, verify: () => expect(backups.exportBackup).toHaveBeenCalledWith(context) },
      { name: "taskboard_ui_prepare_import", input: {}, verify: () => expect(backups.prepareImport).toHaveBeenCalledWith(context) },
      { name: "taskboard_ui_confirm_import", input: { selectionId: "selection-1", confirmationToken: "MERGE 2026-08-17" }, verify: () => expect(backups.confirmImport).toHaveBeenCalledWith({ selectionId: "selection-1", confirmationToken: "MERGE 2026-08-17" }, context) },
      { name: "taskboard_ui_add_attachment", input: { taskId: "task-1" }, verify: () => expect(attachments.add).toHaveBeenCalledWith("task-1", context) },
      { name: "taskboard_ui_create_custom_column", input: { projectId: "project-1", name: "Custom", idempotencyKey: "column-1" }, verify: () => expect(board.createCustomColumn).toHaveBeenCalledWith({ projectId: "project-1", name: "Custom", idempotencyKey: "column-1" }, context) },
      { name: "taskboard_ui_update_column", input: { columnId: "column-1", expectedVersion: 1, name: "Renamed" }, verify: () => expect(board.updateColumn).toHaveBeenCalledWith({ columnId: "column-1", expectedVersion: 1, name: "Renamed" }, context) },
      { name: "taskboard_ui_reorder_column", input: { columnId: "column-1", expectedVersion: 1, targetPosition: 2 }, verify: () => expect(board.reorderColumn).toHaveBeenCalledWith({ columnId: "column-1", expectedVersion: 1, targetPosition: 2 }, context) },
    ];

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      for (const call of calls) {
        const result = await client.callTool({ name: call.name, arguments: call.input });
        expect(result.isError, call.name).not.toBe(true);
        call.verify();
      }
      expect(board.detail).toHaveBeenCalledWith("task-1");
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it("persists MCP provenance for an app-only mutation", async () => {
    database = openDatabase({ databasePath: ":memory:" });
    new ProjectRepository(database).create({
      id: "project-1",
      name: "Demo",
      path: "D:/demo",
      type: "directory",
    });
    const tasks = new TaskRepository(database);
    const task = tasks.create({
      id: "task-1",
      key: "DEMO-1",
      projectId: "project-1",
      title: "Audit MCP provenance",
      description: "",
      acceptanceCriteria: [],
    }, "seed-task-1");
    const application = new TaskboardApplication({
      database,
      storagePath: ":memory:",
      attachmentRoot: "D:/attachments",
      chooseFile: async () => null,
    });
    const server = createTaskboardMcpServer({ application, uiHtml: "<!doctype html>" });
    const client = new Client({ name: "taskboard-audit-persistence-test", version: "1.0.0" }, { capabilities: {} });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const result = await client.callTool({
        name: "taskboard_ui_archive_tasks",
        arguments: { tasks: [{ taskId: task.id, expectedVersion: task.version }], archived: true },
      });
      const detail = await application.board.detail(task.id);

      expect(result.isError).not.toBe(true);
      expect(tasks.get(task.id)?.archived).toBe(true);
      expect(detail.auditEvents).toContainEqual(expect.objectContaining({
        operation: "task.archived",
        actor: "user",
        source: "mcp",
      }));
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it("keeps lifecycle test seams out of the public package barrel", () => {
    expect(taskboardMcp).not.toHaveProperty("TaskboardServerLifecycleDependencies");
    expect(taskboardMcp).not.toHaveProperty("runTaskboardServerLifecycle");
    expect(taskboardMcp).not.toHaveProperty("reportTaskboardSignalError");
  });
});

describe("Taskboard MCP server lifecycle", () => {
  it("keeps a successful connection open until the first signal", async () => {
    const closeDatabase = vi.fn();
    const closeServer = vi.fn(async () => undefined);
    const signals = fakeSignals();

    await runTaskboardServerLifecycle({
      openDatabase: () => ({ close: closeDatabase }),
      initialize: async () => ({ connect: async () => undefined, close: closeServer }),
      signals,
    });

    expect(closeServer).not.toHaveBeenCalled();
    expect(closeDatabase).not.toHaveBeenCalled();
    expect(signals.listener("SIGINT")).toBeTypeOf("function");
    expect(signals.listener("SIGTERM")).toBeTypeOf("function");

    signals.emit("SIGTERM");
    await vi.waitFor(() => expect(closeDatabase).toHaveBeenCalledOnce());
  });

  it("closes the database when initialization fails after opening it", async () => {
    const closeDatabase = vi.fn();

    await expect(runTaskboardServerLifecycle({
      openDatabase: () => ({ close: closeDatabase }),
      initialize: async () => { throw new Error("UI_READ_FAILED"); },
      signals: fakeSignals(),
    })).rejects.toThrow("UI_READ_FAILED");

    expect(closeDatabase).toHaveBeenCalledOnce();
  });

  it("closes the server and database when connect fails", async () => {
    const closeDatabase = vi.fn();
    const closeServer = vi.fn(async () => undefined);

    await expect(runTaskboardServerLifecycle({
      openDatabase: () => ({ close: closeDatabase }),
      initialize: async () => ({
        connect: async () => { throw new Error("CONNECT_FAILED"); },
        close: closeServer,
      }),
      signals: fakeSignals(),
    })).rejects.toThrow("CONNECT_FAILED");

    expect(closeServer).toHaveBeenCalledOnce();
    expect(closeDatabase).toHaveBeenCalledOnce();
  });

  it("preserves startup failure ahead of server and database cleanup failures", async () => {
    const closeDatabase = vi.fn(() => { throw new Error("DATABASE_CLOSE_FAILED"); });
    const closeServer = vi.fn(async () => { throw new Error("SERVER_CLOSE_FAILED"); });
    let failure: unknown;

    try {
      await runTaskboardServerLifecycle({
        openDatabase: () => ({ close: closeDatabase }),
        initialize: async () => ({
          connect: async () => { throw new Error("CONNECT_FAILED"); },
          close: closeServer,
        }),
        signals: fakeSignals(),
      });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(AggregateError);
    const errors = (failure as AggregateError).errors;
    expect(errors.map((error) => error.message)).toEqual([
      "CONNECT_FAILED",
      "Taskboard server and database cleanup failed.",
    ]);
    expect((errors[1] as AggregateError).errors.map((error) => error.message)).toEqual([
      "SERVER_CLOSE_FAILED",
      "DATABASE_CLOSE_FAILED",
    ]);
    expect(closeServer).toHaveBeenCalledOnce();
    expect(closeDatabase).toHaveBeenCalledOnce();
  });

  it("closes the database and handles a signal close failure", async () => {
    const closeDatabase = vi.fn();
    const signalError = vi.fn();
    const signals = fakeSignals(signalError);
    const closeServer = vi.fn(async () => { throw new Error("CLOSE_FAILED"); });

    await runTaskboardServerLifecycle({
      openDatabase: () => ({ close: closeDatabase }),
      initialize: async () => ({ connect: async () => undefined, close: closeServer }),
      signals,
    });
    signals.emit("SIGINT");

    await vi.waitFor(() => expect(signalError).toHaveBeenCalledWith(expect.objectContaining({ message: "CLOSE_FAILED" })));
    expect(closeServer).toHaveBeenCalledOnce();
    expect(closeDatabase).toHaveBeenCalledOnce();
  });

  it("shares one shutdown across concurrent signals and removes both listeners", async () => {
    const closeDatabase = vi.fn();
    const signals = fakeSignals();
    const closeServer = vi.fn(async () => undefined);

    await runTaskboardServerLifecycle({
      openDatabase: () => ({ close: closeDatabase }),
      initialize: async () => ({ connect: async () => undefined, close: closeServer }),
      signals,
    });
    const interrupt = signals.listener("SIGINT");
    const terminate = signals.listener("SIGTERM");
    interrupt();
    terminate();
    await vi.waitFor(() => expect(closeDatabase).toHaveBeenCalledOnce());

    expect(closeServer).toHaveBeenCalledOnce();
    expect(closeDatabase).toHaveBeenCalledOnce();
    expect(signals.remove).toHaveBeenCalledTimes(2);
  });

  it("reports production signal cleanup failures and marks the process failed", () => {
    const previousExitCode = process.exitCode;
    const write = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    process.exitCode = undefined;
    try {
      reportTaskboardSignalError(new Error("CLOSE_FAILED"));

      expect(write).toHaveBeenCalledWith(expect.stringContaining("CLOSE_FAILED"));
      expect(process.exitCode).toBe(1);
    } finally {
      write.mockRestore();
      process.exitCode = previousExitCode;
    }
  });
});

function fakeSignals(onError = vi.fn()) {
  const listeners = new Map<NodeJS.Signals, () => void>();
  return {
    add: vi.fn((signal: NodeJS.Signals, listener: () => void) => {
      listeners.set(signal, listener);
    }),
    remove: vi.fn((signal: NodeJS.Signals, listener: () => void) => {
      if (listeners.get(signal) === listener) listeners.delete(signal);
    }),
    onError,
    emit(signal: NodeJS.Signals) { listeners.get(signal)?.(); },
    listener(signal: NodeJS.Signals) {
      const listener = listeners.get(signal);
      if (!listener) throw new Error(`Missing ${signal} listener.`);
      return listener;
    },
  };
}
