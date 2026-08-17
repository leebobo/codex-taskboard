import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { CommentRepository, ProjectRepository, TaskRepository, openDatabase, type DatabaseHandle } from "../../db/src/index.js";
import { exportDatabaseBackup, importDatabaseBackup } from "../src/index.js";

describe("database backup adapter", () => {
  const roots: string[] = [];
  const handles: DatabaseHandle[] = [];
  afterEach(() => { handles.splice(0).forEach((handle) => handle.close()); });

  it("exports and incrementally imports full task data and attachments", async () => {
    const sourceRoot = mkdtempSync(join(tmpdir(), "taskboard-source-")); roots.push(sourceRoot);
    const sourceAttachments = join(sourceRoot, "attachments"); await mkdir(sourceAttachments);
    const source = openDatabase({ databasePath: join(sourceRoot, "source.sqlite3") }); handles.push(source);
    const projects = new ProjectRepository(source); const tasks = new TaskRepository(source); const comments = new CommentRepository(source);
    projects.create({ id: "project-1", name: "Demo", path: "D:/demo", type: "directory" });
    const task = tasks.create({ id: "task-1", key: "DEMO-1", projectId: "project-1", title: "Full task", description: "Complete description", acceptanceCriteria: ["A", "B"], priority: "high", executionMode: "current_directory" }, "create");
    comments.create({ id: "comment-1", taskId: task.id, author: "user", body: "Preserved comment" }, "comment");
    const bytes = new TextEncoder().encode("attachment");
    await writeFile(join(sourceAttachments, "attachment-1.bin"), bytes);
    source.db.prepare("INSERT INTO attachments(id, task_id, name, managed_path, mime_type, size, checksum, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run("attachment-1", task.id, "notes.txt", "attachment-1.bin", "text/plain", bytes.length, "checksum", new Date().toISOString());
    const archive = await exportDatabaseBackup({ database: source, attachmentRoot: sourceAttachments });

    const targetRoot = mkdtempSync(join(tmpdir(), "taskboard-target-")); roots.push(targetRoot);
    const targetAttachments = join(targetRoot, "attachments"); await mkdir(targetAttachments);
    const target = openDatabase({ databasePath: join(targetRoot, "target.sqlite3") }); handles.push(target);
    const result = await importDatabaseBackup({ database: target, attachmentRoot: targetAttachments, archive, createId: (kind, id) => `${kind}-copy-${id}` });
    const restored = new TaskRepository(target).get("task-1");

    expect(restored).toMatchObject({ title: "Full task", description: "Complete description", acceptanceCriteria: ["A", "B"], priority: "high" });
    expect(new CommentRepository(target).listByTask("task-1")[0]?.body).toBe("Preserved comment");
    expect(await readFile(join(targetAttachments, "attachment-1.bin"))).toEqual(Buffer.from(bytes));
    expect(result.report.added.tasks).toBe(1);
  });

  it("keeps both task versions as copies when an imported task conflicts", async () => {
    const root = mkdtempSync(join(tmpdir(), "taskboard-conflict-")); roots.push(root);
    const attachments = join(root, "attachments"); await mkdir(attachments);
    const database = openDatabase({ databasePath: join(root, "target.sqlite3") }); handles.push(database);
    const projects = new ProjectRepository(database); const tasks = new TaskRepository(database);
    projects.create({ id: "project-1", name: "Demo", path: "D:/demo", type: "directory" });
    tasks.create({ id: "task-1", key: "DEMO-1", projectId: "project-1", title: "Local version", description: "", acceptanceCriteria: [], executionMode: "current_directory" }, "local");

    const sourceRoot = mkdtempSync(join(tmpdir(), "taskboard-import-")); roots.push(sourceRoot);
    const source = openDatabase({ databasePath: join(sourceRoot, "source.sqlite3") }); handles.push(source);
    new ProjectRepository(source).create({ id: "project-1", name: "Demo", path: "D:/demo", type: "directory" });
    new TaskRepository(source).create({ id: "task-1", key: "DEMO-1", projectId: "project-1", title: "Imported version", description: "", acceptanceCriteria: [], executionMode: "current_directory" }, "imported");
    const archive = await exportDatabaseBackup({ database: source, attachmentRoot: join(sourceRoot, "attachments") });
    const result = await importDatabaseBackup({ database, attachmentRoot: attachments, archive, createId: (kind, id) => `${kind}-copy-${id}` });
    const all = new TaskRepository(database).listByProject("project-1");
    expect(all.map((task) => task.title)).toEqual(expect.arrayContaining(["Local version", "Imported version"]));
    expect(result.report.conflictCopies.tasks).toBe(1);
  });
});

describe("database backup conflict persistence", () => {
  const handles: DatabaseHandle[] = [];
  afterEach(() => { handles.splice(0).forEach((handle) => handle.close()); });

  it("keeps a project conflict copy without violating the unique project path", async () => {
    const root = mkdtempSync(join(tmpdir(), "taskboard-project-conflict-"));
    const database = openDatabase({ databasePath: join(root, "target.sqlite3") }); handles.push(database);
    new ProjectRepository(database).create({ id: "project-1", name: "Local", path: "D:/shared", type: "directory" });
    const sourceRoot = mkdtempSync(join(tmpdir(), "taskboard-project-import-"));
    const source = openDatabase({ databasePath: join(sourceRoot, "source.sqlite3") }); handles.push(source);
    new ProjectRepository(source).create({ id: "project-1", name: "Imported", path: "D:/shared", type: "directory" });
    const archive = await exportDatabaseBackup({ database: source, attachmentRoot: join(sourceRoot, "attachments") });

    const result = await importDatabaseBackup({ database, attachmentRoot: join(root, "attachments"), archive, createId: (kind, id) => `${kind}-copy-${id}` });
    const restored = new ProjectRepository(database).list();
    expect(restored).toHaveLength(2);
    expect(new Set(restored.map((project) => project.path)).size).toBe(2);
    expect(result.report.conflictCopies.projects).toBe(1);
  });

  it("imports transactionally when local unread events exist", async () => {
    const root = mkdtempSync(join(tmpdir(), "taskboard-unread-import-"));
    const database = openDatabase({ databasePath: join(root, "target.sqlite3") }); handles.push(database);
    new ProjectRepository(database).create({ id: "project-1", name: "Local", path: "D:/local", type: "directory" });
    new TaskRepository(database).create({ id: "task-1", key: "LOCAL-1", projectId: "project-1", title: "Local", description: "", acceptanceCriteria: [], executionMode: "current_directory" }, "local-unread");
    database.db.prepare("INSERT INTO unread_events(id, task_id, kind, message, created_at) VALUES (?, ?, ?, ?, ?)").run("unread-1", "task-1", "attention", "Needs attention", new Date().toISOString());
    const sourceRoot = mkdtempSync(join(tmpdir(), "taskboard-unread-source-"));
    const source = openDatabase({ databasePath: join(sourceRoot, "source.sqlite3") }); handles.push(source);
    new ProjectRepository(source).create({ id: "project-2", name: "Imported", path: "D:/imported", type: "directory" });
    const archive = await exportDatabaseBackup({ database: source, attachmentRoot: join(sourceRoot, "attachments") });

    await expect(importDatabaseBackup({ database, attachmentRoot: join(root, "attachments"), archive, createId: (kind, id) => `${kind}-copy-${id}` })).resolves.toBeDefined();
  });
});
