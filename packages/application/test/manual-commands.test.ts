import { afterEach, describe, expect, it } from "vitest";

import {
  AuditRepository,
  openDatabase,
  ProjectRepository,
  SessionRepository,
  type DatabaseHandle
} from "../../db/src/index.js";
import { TaskboardService } from "../src/index.js";

const projectPath = "D:/repo";
const browser = { actor: "user", source: "browser" } as const;
const codex = {
  actor: "codex",
  source: "cli",
  session: { sessionId: "session-1", cwd: projectPath }
} as const;

describe("manual task commands", () => {
  let database: DatabaseHandle | undefined;
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  async function fixture() {
    database = openDatabase({ databasePath: ":memory:" });
    const service = new TaskboardService(database, { detectProjectType: async () => "directory" });
    const sessions = new SessionRepository(database);
    const audit = new AuditRepository(database);
    const projects = new ProjectRepository(database);
    const bound = await service.bindProject({ projectPath, idempotencyKey: "bind-1" }, browser);
    cleanup = () => database?.close();
    return { service, sessions, audit, project: projects.get(bound.project.id)!, cleanup };
  }

  it("creates browser tasks without inventing a Codex session", async () => {
    const { service, sessions, audit, project } = await fixture();
    const result = await service.createTask({
      projectId: project.id,
      title: "Manual task",
      description: "Created in the board",
      acceptanceCriteria: [],
      priority: "medium",
      labels: ["browser"],
      dueDate: "2026-09-01T00:00:00.000Z",
      executionMode: "existing_branch",
      parentTaskId: null,
      sourceTaskId: null,
      idempotencyKey: "manual-1"
    }, browser);
    expect(sessions.listByTask(result.task.id)).toEqual([]);
    expect(audit.listForEntity("task", result.task.id)[0]?.source).toBe("browser");
    expect(result.task).toMatchObject({ labels: ["browser"], dueDate: "2026-09-01T00:00:00.000Z", executionMode: "existing_branch", lifecycleState: "todo" });
  });

  it("associates the exact CLI session and updates planning fields", async () => {
    const { service, sessions, audit } = await fixture();
    const created = await service.createTask({
      title: "CLI task", description: "", acceptanceCriteria: [], priority: "high",
      idempotencyKey: "cli-1"
    }, codex);
    const updated = service.updateTask({
      taskId: created.task.id,
      expectedVersion: created.task.version,
      patch: { title: "Renamed", labels: ["local-app"] }
    }, browser);
    expect(sessions.listByTask(created.task.id)[0]?.sessionId).toBe("session-1");
    expect(updated.task.title).toBe("Renamed");
    expect(audit.listForEntity("task", created.task.id).find((event) => event.operation === "task.created")?.source).toBe("cli");
  });
});
