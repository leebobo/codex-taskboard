import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  IdempotencyStore,
  ProjectRepository,
  SessionRepository,
  TaskRepository,
  mergeTransaction,
  openDatabase,
  type DatabaseHandle
} from "../src/index.js";

describe("SQLite concurrency contracts", () => {
  let database: DatabaseHandle;

  beforeEach(() => {
    database = openDatabase({ databasePath: ":memory:" });
  });

  afterEach(() => database.close());

  it("allows one writable session per worktree", () => {
    const sessions = new SessionRepository(database);
    expect(sessions.acquireWriteLock("D:/demo/.worktrees/task-1", "session-1").acquired).toBe(true);
    expect(sessions.acquireWriteLock("D:/demo/.worktrees/task-1", "session-1").acquired).toBe(true);
    expect(() => sessions.acquireWriteLock("D:/demo/.worktrees/task-1", "session-2"))
      .toThrowError(expect.objectContaining({ code: "WORKTREE_WRITE_LOCKED" }));
    expect(sessions.releaseWriteLock("D:/demo/.worktrees/task-1", "session-2")).toBe(false);
    expect(sessions.releaseWriteLock("D:/demo/.worktrees/task-1", "session-1")).toBe(true);
  });

  it("returns the original result for the same idempotency operation", () => {
    const store = new IdempotencyStore(database);
    let calls = 0;
    const first = store.getOrCreate("same-key", "append-comment", () => ({ value: ++calls }));
    const replay = store.getOrCreate("same-key", "append-comment", () => ({ value: ++calls }));

    expect(replay).toEqual(first);
    expect(calls).toBe(1);
    expect(() => store.getOrCreate("same-key", "create-task", () => ({ value: 3 }))).toThrow();
  });

  it("rolls back a multi-record merge after a failure", () => {
    const projects = new ProjectRepository(database);
    expect(() => mergeTransaction(database, () => {
      projects.create({ id: "project-1", name: "Demo", path: "D:/demo", type: "git" });
      throw new Error("import failed");
    })).toThrow("import failed");

    expect(projects.get("project-1")).toBeUndefined();
  });

  it("preserves task versions across repository instances", () => {
    const projects = new ProjectRepository(database);
    projects.create({ id: "project-1", name: "Demo", path: "D:/demo", type: "git" });
    const firstRepository = new TaskRepository(database);
    const created = firstRepository.create({
      id: "task-1",
      key: "DEMO-1",
      projectId: "project-1",
      title: "Initial",
      description: "",
      acceptanceCriteria: []
    }, "create-key");
    const updated = firstRepository.update(created.id, created.version, { priority: "high" });

    expect(new TaskRepository(database).get(created.id)?.version).toBe(updated.version);
  });
});
