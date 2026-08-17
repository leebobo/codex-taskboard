import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { AuditRepository, ProjectRepository, TaskRepository, openDatabase, type DatabaseHandle } from "../../db/src/index.js";
import { TaskboardBackupService } from "../src/index.js";

describe("Taskboard backup service", () => {
  let database: DatabaseHandle | undefined;
  afterEach(() => database?.close());

  it("exports through a native destination and requires a one-time import confirmation", async () => {
    const root = mkdtempSync(join(tmpdir(), "taskboard-backup-service-"));
    const attachments = join(root, "attachments"); await mkdir(attachments);
    database = openDatabase({ databasePath: join(root, "taskboard.sqlite3") });
    const projects = new ProjectRepository(database); const tasks = new TaskRepository(database);
    projects.create({ id: "p1", name: "Demo", path: "D:/demo", type: "directory" });
    tasks.create({ id: "t1", key: "DEMO-1", projectId: "p1", title: "Task", description: "", acceptanceCriteria: [], executionMode: "current_directory" }, "create");
    const destination = join(root, "backup.zip");
    const service = new TaskboardBackupService(database, { attachmentRoot: attachments, chooseFile: async (kind) => kind === "save_zip" ? destination : destination });
    const browser = { actor: "user", source: "browser" } as const;
    const mcp = { actor: "codex", source: "mcp" } as const;
    const exported = await service.exportBackup(browser);
    const preview = await service.prepareImport(mcp);
    if ("cancelled" in exported || "cancelled" in preview) throw new Error("dialog unexpectedly cancelled");
    await expect(service.confirmImport({ selectionId: preview.selectionId, confirmationToken: "wrong" }, mcp)).rejects.toThrow(/confirmation/i);
    const imported = await service.confirmImport({ selectionId: preview.selectionId, confirmationToken: preview.confirmationToken }, mcp);
    expect(exported.fileName).toBe("backup.zip");
    expect(preview.summary.tasks).toBe(1);
    expect(imported.skipped).toBeGreaterThan(0);
    expect(new AuditRepository(database).listForEntity("backup", preview.selectionId)[0]).toMatchObject({
      operation: "backup.imported",
      actor: "codex",
      source: "mcp"
    });
    await expect(service.confirmImport({ selectionId: preview.selectionId, confirmationToken: preview.confirmationToken }, mcp)).rejects.toThrow(/selection/i);
  });

  it("returns cancellation without writing or mutating", async () => {
    const root = mkdtempSync(join(tmpdir(), "taskboard-backup-cancel-"));
    database = openDatabase({ databasePath: join(root, "taskboard.sqlite3") });
    const service = new TaskboardBackupService(database, { attachmentRoot: join(root, "attachments"), chooseFile: async () => null });
    const browser = { actor: "user", source: "browser" } as const;
    await expect(service.exportBackup(browser)).resolves.toEqual({ cancelled: true });
    await expect(service.prepareImport(browser)).resolves.toEqual({ cancelled: true });
  });
});
