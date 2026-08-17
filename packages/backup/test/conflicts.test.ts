import { describe, expect, it } from "vitest";

import { importIncremental } from "../src/index.js";
import { backupData } from "./fixtures.js";

describe("conflict copies", () => {
  it("copies a conflicting task and its descendant graph", async () => {
    const local = backupData();
    const imported = backupData();
    imported.tasks[0] = { ...imported.tasks[0]!, title: "Imported version", version: 2 };
    imported.tasks.push({
      ...imported.tasks[0]!,
      id: "child-1",
      title: "Child",
      parentTaskId: "task-1",
      dependencies: ["task-1"]
    });
    imported.comments.push({ id: "child-comment", taskId: "child-1", body: "child", version: 1 });

    const result = await importIncremental({ local, imported, createId: (kind, id) => `${kind}-copy-${id}` });
    const copiedRoot = result.data.tasks.find((task) => task.id === "task-copy-task-1")!;
    const copiedChild = result.data.tasks.find((task) => task.id === "task-copy-child-1")!;

    expect(local.tasks[0]!.title).toBe("Add search");
    expect(copiedRoot.title).toBe("Imported version");
    expect(copiedRoot.sourceTaskId).toBe("task-1");
    expect(copiedChild.parentTaskId).toBe(copiedRoot.id);
    expect(copiedChild.dependencies).toEqual([copiedRoot.id]);
    expect(result.data.comments.find((comment) => comment.body === "child")?.taskId).toBe(copiedChild.id);
    expect(result.report.conflictCopies.tasks).toBe(2);
    expect(result.report.remappedRelationships).toBeGreaterThan(0);
  });

  it("copies a conflicting project graph without duplicating system semantics", async () => {
    const local = backupData();
    const imported = backupData();
    imported.projects[0] = { ...imported.projects[0]!, name: "Imported Demo", version: 2 };

    const result = await importIncremental({ local, imported, createId: (kind, id) => `${kind}-copy-${id}` });
    const copiedProjectId = "project-copy-project-1";
    const copiedColumns = result.data.columns.filter((column) => column.projectId === copiedProjectId);
    const copiedTask = result.data.tasks.find((task) => task.projectId === copiedProjectId)!;

    expect(result.data.projects).toHaveLength(2);
    expect(copiedColumns.map((column) => column.semanticType).sort()).toEqual([
      "done", "in_progress", "in_review", "todo"
    ]);
    expect(new Set(copiedColumns.map((column) => column.semanticType)).size).toBe(4);
    expect(copiedColumns.map((column) => column.id)).toContain(copiedTask.columnId);
    expect(result.report.conflictCopies.projects).toBe(1);
  });

  it("does not copy unrelated project audit events with a task conflict", async () => {
    const local = backupData();
    const imported = backupData();
    imported.tasks[0] = { ...imported.tasks[0]!, title: "Imported version", version: 2 };
    imported.auditEvents.push(
      { id: "project-audit", entityType: "project", entityId: "project-1" },
      { id: "unrelated-audit", entityType: "project", entityId: "project-2" },
    );

    const result = await importIncremental({ local, imported, createId: (kind, id) => `${kind}-copy-${id}` });

    expect(result.data.auditEvents.some((event) => event.id === "audit-copy-unrelated-audit")).toBe(false);
    expect(result.data.auditEvents.find((event) => event.id === "audit-copy-audit-1"))
      .toMatchObject({ entityType: "task", entityId: "task-copy-task-1" });
  });

  it("remaps only the matching project audit event with a project conflict", async () => {
    const local = backupData();
    const imported = backupData();
    imported.projects[0] = { ...imported.projects[0]!, name: "Imported Demo", version: 2 };
    imported.auditEvents.push(
      { id: "project-audit", entityType: "project", entityId: "project-1" },
      { id: "unrelated-audit", entityType: "project", entityId: "project-2" },
    );

    const result = await importIncremental({ local, imported, createId: (kind, id) => `${kind}-copy-${id}` });

    expect(result.data.auditEvents.find((event) => event.id === "audit-copy-project-audit"))
      .toMatchObject({ entityType: "project", entityId: "project-copy-project-1" });
    expect(result.data.auditEvents.some((event) => event.id === "audit-copy-unrelated-audit")).toBe(false);
  });

  it("adds a new custom column before importing tasks that reference it", async () => {
    const local = backupData();
    const imported = backupData();
    imported.columns.push({ id: "blocked", projectId: "project-1", name: "Blocked", semanticType: "custom", order: 4, version: 1 });
    imported.tasks.push({ ...imported.tasks[0]!, id: "task-2", title: "Blocked task", columnId: "blocked", visualColumnId: "blocked" });

    const result = await importIncremental({ local, imported, createId: (kind, id) => `${kind}-copy-${id}` });

    expect(result.data.columns.find((column) => column.id === "blocked")).toMatchObject({ semanticType: "custom" });
    expect(result.data.tasks.find((task) => task.id === "task-2")?.visualColumnId).toBe("blocked");
    expect(result.report.added.columns).toBe(1);
  });

  it("copies the complete project graph when a system column definition conflicts", async () => {
    const local = backupData();
    const imported = backupData();
    imported.columns[0] = { ...imported.columns[0]!, name: "Imported backlog", version: 2 };

    const result = await importIncremental({ local, imported, createId: (kind, id) => `${kind}-copy-${id}` });

    expect(result.report.conflictCopies.projects).toBe(1);
    expect(result.data.projects).toHaveLength(2);
    expect(result.data.columns.find((column) => column.name === "Imported backlog")?.projectId).toBe("project-copy-project-1");
  });
});
