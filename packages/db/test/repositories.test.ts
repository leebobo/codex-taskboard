import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  CommentRepository,
  ExecutionResultRepository,
  ProjectRepository,
  SessionRepository,
  TaskRepository,
  openDatabase,
  type DatabaseHandle
} from "../src/index.js";

describe("SQLite repositories", () => {
  let database: DatabaseHandle;
  let projects: ProjectRepository;
  let tasks: TaskRepository;

  beforeEach(() => {
    database = openDatabase({ databasePath: ":memory:" });
    projects = new ProjectRepository(database);
    tasks = new TaskRepository(database);
    projects.create({ id: "project-1", name: "Demo", path: "D:/demo", type: "git" });
  });

  afterEach(() => database.close());

  it("creates each system column exactly once", () => {
    expect(projects.listColumns("project-1").map((column) => column.semanticType)).toEqual([
      "todo",
      "in_progress",
      "in_review",
      "done"
    ]);
    expect(() => projects.createColumn({
      id: "duplicate-todo",
      projectId: "project-1",
      name: "Another todo",
      semanticType: "todo"
    })).toThrow();
  });

  it("rejects stale task updates without overwriting current data", () => {
    const first = tasks.create({
      id: "task-1",
      key: "DEMO-1",
      projectId: "project-1",
      title: "Initial",
      description: "Description",
      acceptanceCriteria: ["Works"]
    }, "create-key");

    const current = tasks.update(first.id, first.version, { title: "Current" });
    expect(() => tasks.update(first.id, first.version, { title: "Stale" }))
      .toThrowError(expect.objectContaining({ code: "VERSION_CONFLICT" }));
    expect(tasks.get(first.id)?.title).toBe("Current");
    expect(tasks.get(first.id)?.version).toBe(current.version);
  });

  it("replays an idempotent create instead of duplicating a task", () => {
    const input = {
      id: "task-1",
      key: "DEMO-1",
      projectId: "project-1",
      title: "Add search",
      description: "Description",
      acceptanceCriteria: ["Works"]
    };
    const first = tasks.create(input, "same-key");
    const replay = tasks.create({ ...input, id: "task-other" }, "same-key");

    expect(replay.id).toBe(first.id);
    expect(tasks.listByProject("project-1")).toHaveLength(1);
  });

  it("allocates task numbers above the largest existing key after deletion", () => {
    const first = tasks.create({ id: "task-1", key: "DEMO-1", projectId: "project-1", title: "One", description: "", acceptanceCriteria: [] }, "number-1");
    const second = tasks.create({ id: "task-2", key: "DEMO-2", projectId: "project-1", title: "Two", description: "", acceptanceCriteria: [] }, "number-2");
    tasks.update(second.id, second.version, { deletedAt: new Date().toISOString() });
    expect(tasks.nextTaskNumber("project-1")).toBe(3);
    expect(tasks.listDeleted().map((task) => task.id)).toEqual([second.id]);
    expect(first.key).toBe("DEMO-1");
  });

  it("searches task text, comments, evidence, and explicit session summaries", () => {
    const task = tasks.create({
      id: "task-1",
      key: "DEMO-1",
      projectId: "project-1",
      title: "Deploy fix",
      description: "Release the patch",
      acceptanceCriteria: ["keyboard navigation works"]
    }, "create-key");
    new CommentRepository(database).create({
      id: "comment-1",
      taskId: task.id,
      author: "user",
      body: "permission prompt needs review"
    }, "comment-key");
    new SessionRepository(database).upsert({
      id: "association-1",
      taskId: task.id,
      sessionId: "session-1",
      cwd: "D:/demo",
      purpose: "implementation",
      accessMode: "writable",
      state: "waiting_permission",
      summary: "Waiting for package permission",
      active: true
    }, "session-key");
    new ExecutionResultRepository(database).create({
      id: "result-1",
      taskId: task.id,
      sessionId: "session-1",
      evidence: {
        completed: "Added global indexing",
        filesChanged: ["src/search.ts"],
        verification: [{ command: "npm test", result: "passed" }],
        risks: ["None identified"],
        acceptanceSteps: ["Search for deploy"]
      }
    }, "result-key");

    expect(tasks.search("keyboard").map((item) => item.id)).toEqual([task.id]);
    expect(tasks.search("permission").map((item) => item.id)).toEqual([task.id]);
    expect(tasks.search("indexing").map((item) => item.id)).toEqual([task.id]);
    expect(tasks.search("permission (prompt)").map((item) => item.id)).toEqual([task.id]);
  });
});
