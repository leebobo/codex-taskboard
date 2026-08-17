import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AttachmentRepository, openDatabase, type DatabaseHandle } from "../../db/src/index.js";
import type { OperationContext } from "../../application/src/index.js";
import { TaskboardService, TaskboardUiService } from "../src/index.js";

type AutomationService = {
  bindProject(input: Parameters<TaskboardService["bindProject"]>[0]): ReturnType<TaskboardService["bindProject"]>;
  createTask(input: Parameters<TaskboardService["createTask"]>[0]): ReturnType<TaskboardService["createTask"]>;
  startTask(input: Parameters<TaskboardService["startTask"]>[0]): ReturnType<TaskboardService["startTask"]>;
  submitReview(input: Parameters<TaskboardService["submitReview"]>[0]): ReturnType<TaskboardService["submitReview"]>;
  addComment(input: Parameters<TaskboardService["addComment"]>[0]): ReturnType<TaskboardService["addComment"]>;
  requestAttention(input: Parameters<TaskboardService["requestAttention"]>[0]): ReturnType<TaskboardService["requestAttention"]>;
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
    submitReview: (input) => service.submitReview(input, mcpContext(input)),
    addComment: (input) => service.addComment(input, mcpContext(input)),
    requestAttention: (input) => service.requestAttention(input, mcpContext(input)),
  };
}

describe("Taskboard UI service", () => {
  let database: DatabaseHandle;
  let automation: AutomationService;
  let ui: TaskboardUiService;

  beforeEach(async () => {
    database = openDatabase({ databasePath: ":memory:" });
    automation = withMcpContext(new TaskboardService(database, { detectProjectType: async () => "directory" }));
    ui = new TaskboardUiService(database, { storagePath: ":memory:" });
    await automation.bindProject({ projectPath: "D:/demo", displayName: "Demo", idempotencyKey: "bind", sessionId: "s1", cwd: "D:/demo" });
  });
  afterEach(() => database.close());

  it("returns authoritative board and aggregated task detail", async () => {
    const created = await automation.createTask({ title: "Board", description: "Details", acceptanceCriteria: ["Visible"], priority: "high", idempotencyKey: "create", sessionId: "s1", cwd: "D:/demo" });
    automation.addComment({ taskId: created.task.id, sessionId: "s1", cwd: "D:/demo", body: "Explicit context", idempotencyKey: "comment" });
    const snapshot = ui.snapshot();
    const detail = await ui.detail(created.task.id);
    expect(snapshot.projects[0]).toMatchObject({ name: "Demo", type: "directory" });
    expect(snapshot.tasks[0]?.sessionIds).toContain("s1");
    expect(snapshot.tasks[0]?.sessionStates).toContain("active");
    expect(detail.comments[0]?.body).toBe("Explicit context");
  });

  it("allows only explicit user acceptance and requires rejection reasons", async () => {
    const created = await automation.createTask({ title: "Review", description: "", acceptanceCriteria: [], priority: "medium", idempotencyKey: "create", sessionId: "s1", cwd: "D:/demo" });
    const started = await automation.startTask({ taskId: created.task.id, expectedVersion: created.task.version, idempotencyKey: "start", sessionId: "s1", cwd: "D:/demo" });
    const review = await automation.submitReview({ taskId: started.task.id, expectedVersion: started.task.version, idempotencyKey: "review", sessionId: "s1", cwd: "D:/demo", evidence: { completed: "Done", filesChanged: ["a.ts"], verification: [{ command: "npm test", result: "passed" }], risks: ["None known"], acceptanceSteps: ["Open board"] } });
    expect(() => ui.rejectReview({ taskId: review.task.id, expectedVersion: review.task.version, reason: "" })).toThrowError(/reason/i);
    expect(() => ui.acceptReview({ taskId: review.task.id, expectedVersion: review.task.version, note: "Verified", confirmationToken: "wrong" })).toThrowError(/confirmation/i);
    expect(() => ui.acceptReview({ taskId: review.task.id, expectedVersion: review.task.version, note: "Verified", confirmationToken: `ACCEPT ${review.task.key}` }, { actor: "codex", source: "mcp" })).toThrowError(/explicit user/i);
    const accepted = ui.acceptReview({ taskId: review.task.id, expectedVersion: review.task.version, note: "Verified", confirmationToken: `ACCEPT ${review.task.key}` });
    expect(accepted.tasks.find((task) => task.id === review.task.id)?.lifecycleState).toBe("done");
    const acceptanceAudit = (await ui.detail(review.task.id)).auditEvents.find((event) => event.operation === "review.accepted");
    expect(acceptanceAudit).toMatchObject({ source: "browser", next: { lifecycleState: "done", evidenceId: expect.any(String) } });
  });

  it("marks visible reminders read and blocks review moves without evidence", async () => {
    const created = await automation.createTask({ title: "Attention", description: "", acceptanceCriteria: [], priority: "medium", idempotencyKey: "create", sessionId: "s1", cwd: "D:/demo" });
    const started = await automation.startTask({ taskId: created.task.id, expectedVersion: created.task.version, idempotencyKey: "start", sessionId: "s1", cwd: "D:/demo" });
    const attention = automation.requestAttention({ taskId: started.task.id, expectedVersion: started.task.version, kind: "input_required", message: "Need input", idempotencyKey: "attention", sessionId: "s1", cwd: "D:/demo" });
    expect(() => ui.moveTask({ taskId: attention.task.id, targetColumnId: `${attention.task.projectId}:in_review`, expectedVersion: attention.task.version })).toThrowError(/evidence/i);
    const read = ui.markRead({ taskIds: [attention.task.id] });
    expect(read.tasks.find((task) => task.id === attention.task.id)?.unreadKinds).toEqual([]);
  });

  it("creates a copied task or a child task without inheriting execution state", async () => {
    const created = await automation.createTask({ title: "Original", description: "Context", acceptanceCriteria: ["Pass"], priority: "high", idempotencyKey: "create", sessionId: "s1", cwd: "D:/demo" });
    const copy = ui.duplicateTask({ taskId: created.task.id, mode: "copy", idempotencyKey: "copy" });
    const child = ui.duplicateTask({ taskId: created.task.id, mode: "subtask", idempotencyKey: "child" });
    const copiedTask = copy.tasks.find((task) => task.sourceTaskId === created.task.id);
    const childTask = child.tasks.find((task) => task.parentTaskId === created.task.id);
    expect(copiedTask).toMatchObject({ lifecycleState: "todo", sessionIds: [] });
    expect(childTask).toMatchObject({ lifecycleState: "todo", sourceTaskId: null, sessionIds: [] });
  });

  it("soft deletes, restores, and permanently purges only with an exact token", async () => {
    const created = await automation.createTask({ title: "Disposable", description: "", acceptanceCriteria: [], priority: "low", idempotencyKey: "create", sessionId: "s1", cwd: "D:/demo" });
    const deleted = ui.softDelete({ taskId: created.task.id, expectedVersion: created.task.version });
    const deletedTask = deleted.tasks.find((task) => task.id === created.task.id)!;
    expect(deletedTask.deletedAt).not.toBeNull();
    const restored = ui.restoreTask({ taskId: created.task.id, expectedVersion: deletedTask.version });
    const restoredTask = restored.tasks.find((task) => task.id === created.task.id)!;
    expect(restoredTask.deletedAt).toBeNull();
    const deletedAgain = ui.softDelete({ taskId: created.task.id, expectedVersion: restoredTask.version });
    const purgePreview = ui.preparePurge({ taskId: created.task.id });
    expect(purgePreview.impact.taskCount).toBe(1);
    await expect(ui.confirmPurge({ selectionId: purgePreview.selectionId, confirmationToken: "wrong" })).rejects.toThrow(/confirmation/i);
    const purged = await ui.confirmPurge({ selectionId: purgePreview.selectionId, confirmationToken: purgePreview.confirmationToken });
    expect(purged.tasks.find((task) => task.id === created.task.id)).toBeUndefined();
    expect(deletedAgain.tasks.find((task) => task.id === created.task.id)?.deletedAt).not.toBeNull();
  });

  it("removes managed attachment files when a recycled task is permanently purged", async () => {
    const root = await mkdtemp(join(tmpdir(), "taskboard-purge-"));
    try {
      const created = await automation.createTask({ title: "Attachment", description: "", acceptanceCriteria: [], priority: "low", idempotencyKey: "attachment-task", sessionId: "s1", cwd: "D:/demo" });
      await writeFile(join(root, "managed.txt"), "data");
      new AttachmentRepository(database).create({ id: "attachment-1", taskId: created.task.id, name: "source.txt", managedPath: "managed.txt", mimeType: "text/plain", size: 4, checksum: "checksum", createdAt: new Date().toISOString() });
      ui = new TaskboardUiService(database, { storagePath: ":memory:", attachmentRoot: root });
      ui.softDelete({ taskId: created.task.id, expectedVersion: created.task.version });
      const prepared = ui.preparePurge({ taskId: created.task.id });
      await ui.confirmPurge({ selectionId: prepared.selectionId, confirmationToken: prepared.confirmationToken });
      await expect(access(join(root, "managed.txt"))).rejects.toThrow();
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("previews and empties the recycle bin in one atomic confirmation", async () => {
    const first = await automation.createTask({ title: "First", description: "", acceptanceCriteria: [], priority: "low", idempotencyKey: "empty-first", sessionId: "s1", cwd: "D:/demo" });
    const second = await automation.createTask({ title: "Second", description: "", acceptanceCriteria: [], priority: "low", idempotencyKey: "empty-second", sessionId: "s1", cwd: "D:/demo" });
    ui.softDelete({ taskId: first.task.id, expectedVersion: first.task.version });
    ui.softDelete({ taskId: second.task.id, expectedVersion: second.task.version });
    const prepared = ui.prepareEmptyRecycleBin();
    expect(prepared.impact.taskCount).toBe(2);
    expect(prepared.confirmationToken).toBe("DELETE ALL 2");
    await ui.confirmPurge({ selectionId: prepared.selectionId, confirmationToken: prepared.confirmationToken });
    expect(ui.recycleBin()).toEqual([]);
  });

  it("returns recycle-bin tasks across every project", async () => {
    const first = await automation.createTask({ title: "First", description: "", acceptanceCriteria: [], priority: "low", idempotencyKey: "first", sessionId: "s1", cwd: "D:/demo" });
    await automation.bindProject({ projectPath: "D:/second", displayName: "Second", idempotencyKey: "bind-second", sessionId: "s2", cwd: "D:/second" });
    const second = await automation.createTask({ title: "Second", description: "", acceptanceCriteria: [], priority: "low", idempotencyKey: "second", sessionId: "s2", cwd: "D:/second" });
    ui.softDelete({ taskId: first.task.id, expectedVersion: first.task.version });
    ui.softDelete({ taskId: second.task.id, expectedVersion: second.task.version });
    expect(new Set(ui.recycleBin().map((task) => task.projectId))).toEqual(new Set([first.task.projectId, second.task.projectId]));
  });

  it("reorders tasks and archives a selected batch with audit records", async () => {
    const first = await automation.createTask({ title: "First", description: "", acceptanceCriteria: [], priority: "low", idempotencyKey: "batch-first", sessionId: "s1", cwd: "D:/demo" });
    const second = await automation.createTask({ title: "Second", description: "", acceptanceCriteria: [], priority: "low", idempotencyKey: "batch-second", sessionId: "s1", cwd: "D:/demo" });
    const moved = ui.moveTask({ taskId: second.task.id, expectedVersion: second.task.version, targetColumnId: `${second.task.projectId}:todo`, targetPosition: 0 });
    expect(moved.tasks.filter((task) => task.visualColumnId.endsWith(":todo"))[0]?.id).toBe(second.task.id);
    const currentFirst = moved.tasks.find((task) => task.id === first.task.id)!;
    const currentSecond = moved.tasks.find((task) => task.id === second.task.id)!;
    const archived = ui.archiveTasks({ tasks: [{ taskId: currentFirst.id, expectedVersion: currentFirst.version }, { taskId: currentSecond.id, expectedVersion: currentSecond.version }] });
    expect(archived.tasks.filter((task) => task.archived)).toHaveLength(2);
    expect((await ui.detail(first.task.id)).auditEvents.some((event) => event.operation === "task.archived")).toBe(true);
    const archivedFirst = archived.tasks.find((task) => task.id === first.task.id)!;
    const restored = ui.archiveTasks({ tasks: [{ taskId: archivedFirst.id, expectedVersion: archivedFirst.version }], archived: false });
    expect(restored.tasks.find((task) => task.id === first.task.id)?.archived).toBe(false);
  });

  it("moves a selected batch atomically", async () => {
    const first = await automation.createTask({ title: "First", description: "", acceptanceCriteria: [], priority: "low", idempotencyKey: "move-first", sessionId: "s1", cwd: "D:/demo" });
    const second = await automation.createTask({ title: "Second", description: "", acceptanceCriteria: [], priority: "low", idempotencyKey: "move-second", sessionId: "s1", cwd: "D:/demo" });
    const moved = ui.moveTasks({ tasks: [{ taskId: first.task.id, expectedVersion: first.task.version }, { taskId: second.task.id, expectedVersion: second.task.version }], targetColumnId: `${first.task.projectId}:in_progress` });
    expect(moved.tasks.filter((task) => task.lifecycleState === "in_progress")).toHaveLength(2);
    expect(() => ui.moveTasks({ tasks: [{ taskId: first.task.id, expectedVersion: first.task.version }], targetColumnId: `${first.task.projectId}:todo` })).toThrowError(/version/i);
  });

  it("shows stale active session reports as unknown without changing task state", async () => {
    const created = await automation.createTask({ title: "Stale", description: "", acceptanceCriteria: [], priority: "low", idempotencyKey: "stale-task", sessionId: "s1", cwd: "D:/demo" });
    database.db.prepare("UPDATE session_associations SET last_reported_at = ? WHERE task_id = ?").run("2026-08-14T00:00:00.000Z", created.task.id);
    ui = new TaskboardUiService(database, { storagePath: ":memory:", staleAfterMs: 60_000, now: () => Date.parse("2026-08-14T01:00:00.000Z") });
    expect(ui.snapshot().tasks[0]?.sessionStates).toEqual(["unknown"]);
    expect((await ui.detail(created.task.id)).sessions[0]?.state).toBe("unknown");
    expect(ui.snapshot().tasks[0]?.lifecycleState).toBe("todo");
  });

  it("creates, renames, reorders, and hides board columns with version checks", async () => {
    const projectId = ui.snapshot().selectedProjectId!;
    const created = ui.createCustomColumn({ projectId, name: "Blocked", idempotencyKey: "column-create" });
    const custom = created.columns.find((column) => column.semanticType === "custom")!;
    expect(custom).toMatchObject({ name: "Blocked", hidden: false });

    const updated = ui.updateColumn({ columnId: custom.id, expectedVersion: custom.version, name: "Ready", hidden: true, wipLimit: 2 });
    const renamed = updated.columns.find((column) => column.id === custom.id)!;
    expect(renamed).toMatchObject({ name: "Ready", hidden: true, wipLimit: 2 });

    const reordered = ui.reorderColumn({ columnId: renamed.id, expectedVersion: renamed.version, targetPosition: 0 });
    expect(reordered.columns[0]?.id).toBe(custom.id);
    expect(() => ui.updateColumn({ columnId: custom.id, expectedVersion: custom.version, name: "Stale" })).toThrowError(/version/i);
    expect(database.db.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE entity_type = 'column'").get())
      .toMatchObject({ count: 3 });
  });
});
