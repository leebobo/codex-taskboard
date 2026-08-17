import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

import { runCli } from "../../cli/src/main.js";
import type { TaskboardApplication } from "../../application/src/index.js";
import { DomainError } from "../../domain/src/index.js";
import { SafeLogger } from "../src/logger.js";
import { createTaskboardHttpServer } from "../src/server.js";
import { startHttpFixture } from "./http-fixture.js";

const execFileAsync = promisify(execFile);

async function waitUntil(check: () => boolean | Promise<boolean>, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!await check()) {
    if (Date.now() >= deadline) throw new Error("WAIT_TIMEOUT");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function availablePort(): Promise<number> {
  const server = createNetServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port: 0 }, resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("TEST_PORT_INVALID");
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

describe("loopback HTTP server", () => {
  it("preserves a worktree permission error as HTTP 403", async () => {
    const runtime = {
      pid: process.pid,
      instanceId: "permission-instance",
      controlCredential: "permission-control",
      startedAt: "2026-08-15T00:00:00.000Z",
    };
    const details = {
      branch: "task/plugs-2",
      destinationPath: "D:\\.codex-taskboard-worktrees\\PLUGS-2",
      operation: "mkdir",
      taskId: "task-2",
      taskKey: "PLUGS-2",
    };
    const application = {
      tasks: {
        startTask: async () => {
          throw new DomainError(
            "WORKTREE_PERMISSION_DENIED",
            "Taskboard runtime cannot write the task worktree destination.",
            details,
          );
        },
      },
    } as unknown as TaskboardApplication;
    const server = createTaskboardHttpServer({
      application,
      runtime,
      uiHtml: "<!doctype html>",
      chooseFile: async () => null,
    });
    try {
      const descriptor = await server.listen({ host: "127.0.0.1", port: 0 });
      const response = await fetch("http://127.0.0.1:" + descriptor.port + "/api/v1/tasks/task-2/start", {
        method: "POST",
        headers: {
          authorization: "Bearer permission-control",
          "content-type": "application/json",
          "x-taskboard-instance": "permission-instance",
        },
        body: JSON.stringify({
          expectedVersion: 1,
          sessionId: "session-1",
          cwd: "D:/repo",
          idempotencyKey: "permission-start",
        }),
      });

      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        ok: false,
        error: {
          code: "WORKTREE_PERMISSION_DENIED",
          message: "Taskboard runtime cannot write the task worktree destination.",
          details,
        },
      });
    } finally {
      await server.close();
    }
  });

  it("boots a browser session, redirects cleanly, mutates through the app, and emits invalidation", async () => {
    const fixture = await startHttpFixture();
    try {
      const bootstrap = await fixture.control.post<{ token: string }>("/api/v1/session/bootstrap", {});
      const exchange = await fetch(`${fixture.origin}/bootstrap?token=${bootstrap.token}`, { redirect: "manual" });
      expect(exchange.status).toBe(303);
      expect(exchange.headers.get("location")).toBe("/");
      const browser = fixture.browser(exchange);
      const session = await browser.get<{ csrfToken: string }>("/api/v1/session");
      const event = browser.nextEvent();
      await browser.post("/api/v1/projects/bind", {
        displayName: "Demo",
        idempotencyKey: "bind-1",
      }, session.csrfToken);
      expect(await event).toMatchObject({ scope: "projects" });
    } finally {
      await fixture.close();
    }
  });

  it("registers every explicit route instead of falling through parameterized paths", async () => {
    const fixture = await startHttpFixture();
    const routes = [
      ["POST", "/api/v1/session/bootstrap"],
      ["GET", "/api/v1/session"],
      ["POST", "/api/v1/session/heartbeat"],
      ["GET", "/api/v1/events"],
      ["GET", "/api/v1/diagnostics"],
      ["POST", "/api/v1/control/stop"],
      ["GET", "/api/v1/projects"],
      ["GET", "/api/v1/projects/project-1"],
      ["GET", "/api/v1/board"],
      ["GET", "/api/v1/tasks"],
      ["GET", "/api/v1/tasks/task-1"],
      ["GET", "/api/v1/search"],
      ["GET", "/api/v1/recycle-bin"],
      ["POST", "/api/v1/projects/bind"],
      ["POST", "/api/v1/tasks"],
      ["PATCH", "/api/v1/tasks/task-1"],
      ["POST", "/api/v1/tasks/task-1/move"],
      ["POST", "/api/v1/tasks/move-batch"],
      ["POST", "/api/v1/tasks/mark-read"],
      ["POST", "/api/v1/tasks/archive"],
      ["POST", "/api/v1/tasks/task-1/duplicate"],
      ["POST", "/api/v1/tasks/task-1/delete"],
      ["POST", "/api/v1/tasks/task-1/restore"],
      ["POST", "/api/v1/tasks/task-1/purge/prepare"],
      ["POST", "/api/v1/recycle-bin/purge/prepare"],
      ["POST", "/api/v1/purge/confirm"],
      ["POST", "/api/v1/tasks/task-1/start"],
      ["POST", "/api/v1/tasks/task-1/progress"],
      ["POST", "/api/v1/tasks/task-1/session"],
      ["POST", "/api/v1/tasks/task-1/comments"],
      ["POST", "/api/v1/tasks/task-1/attention"],
      ["POST", "/api/v1/tasks/task-1/review"],
      ["POST", "/api/v1/tasks/task-1/review/accept"],
      ["POST", "/api/v1/tasks/task-1/review/reject"],
      ["POST", "/api/v1/tasks/task-1/attachments"],
      ["POST", "/api/v1/backups/export"],
      ["POST", "/api/v1/backups/import/prepare"],
      ["POST", "/api/v1/backups/import/confirm"],
      ["POST", "/api/v1/columns"],
      ["PATCH", "/api/v1/columns/column-1"],
      ["POST", "/api/v1/columns/column-1/reorder"],
    ] as const;
    try {
      for (const [method, path] of routes) {
        const response = await fetch(`${fixture.origin}${path}`, { method });
        const payload = await response.json() as { error?: { code?: string } };
        expect(payload.error?.code, `${method} ${path}`).not.toBe("ROUTE_NOT_FOUND");
      }
    } finally {
      await fixture.close();
    }
  });

  it("maps browser security failures, rejects supplied browser paths, and enforces the body limit", async () => {
    const fixture = await startHttpFixture();
    try {
      const unauthenticated = await fetch(`${fixture.origin}/api/v1/projects`);
      expect(unauthenticated.status).toBe(401);
      expect(await unauthenticated.json()).toMatchObject({ error: { code: "SESSION_INVALID" } });

      const malformedCookie = await fetch(`${fixture.origin}/api/v1/projects`, {
        headers: { cookie: "taskboard_session=%E0%A4%A" },
      });
      expect(malformedCookie.status).toBe(401);
      expect(await malformedCookie.json()).toMatchObject({ error: { code: "SESSION_INVALID" } });

      const bootstrap = await fixture.control.post<{ token: string }>("/api/v1/session/bootstrap", {});
      const exchange = await fetch(`${fixture.origin}/bootstrap?token=${bootstrap.token}`, { redirect: "manual" });
      const browser = fixture.browser(exchange);
      const session = await browser.get<{ csrfToken: string }>("/api/v1/session");
      const suppliedPath = await browser.request("/api/v1/projects/bind", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: fixture.origin,
          "x-taskboard-csrf": session.csrfToken,
        },
        body: JSON.stringify({ projectPath: fixture.projectPath, idempotencyKey: "unsafe-bind" }),
      });
      expect(suppliedPath.status).toBe(400);
      expect(await suppliedPath.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });

      const badOrigin = await browser.request("/api/v1/session/heartbeat", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example",
          "x-taskboard-csrf": session.csrfToken,
        },
        body: "{}",
      });
      expect(badOrigin.status).toBe(403);
      expect(await badOrigin.json()).toMatchObject({ error: { code: "ORIGIN_INVALID" } });

      const oversized = await fixture.control.request("/api/v1/projects/bind", {
        method: "POST",
        body: JSON.stringify({ projectPath: fixture.projectPath, idempotencyKey: "large", padding: "x".repeat(1024 * 1024) }),
      });
      expect(oversized.status).toBe(413);
      expect(await oversized.json()).toMatchObject({ error: { code: "REQUEST_BODY_TOO_LARGE" } });
    } finally {
      await fixture.close();
    }
  });

  it("does not permit callers to select a non-loopback host or fixed port", async () => {
    const runtime = {
      pid: process.pid,
      instanceId: "binding-instance",
      controlCredential: "binding-control",
      startedAt: "2026-08-15T00:00:00.000Z",
    };
    const create = () => createTaskboardHttpServer({
      application: {} as TaskboardApplication,
      runtime,
      uiHtml: "<!doctype html>",
      chooseFile: async () => null,
    });
    const nonLoopback = create();
    try {
      await expect(nonLoopback.listen({ host: "0.0.0.0" as never, port: 0 })).rejects.toThrow("HTTP_LISTEN_OPTIONS_INVALID");
    } finally {
      await nonLoopback.close();
    }
    const fixedPort = create();
    try {
      await expect(fixedPort.listen({ host: "127.0.0.1", port: await availablePort() })).rejects.toThrow("HTTP_LISTEN_OPTIONS_INVALID");
    } finally {
      await fixedPort.close();
    }
  });

  it("refreshes activity for browser heartbeats and control requests", async () => {
    let timestamp = Date.parse("2026-08-15T00:00:00.000Z");
    const fixture = await startHttpFixture({ now: () => timestamp });
    try {
      const bootstrap = await fixture.control.post<{ token: string }>("/api/v1/session/bootstrap", {});
      const exchange = await fetch(`${fixture.origin}/bootstrap?token=${bootstrap.token}`, { redirect: "manual" });
      const browser = fixture.browser(exchange);
      const session = await browser.get<{ csrfToken: string }>("/api/v1/session");
      timestamp += 1_000;
      await browser.post("/api/v1/session/heartbeat", {}, session.csrfToken);
      expect(fixture.server.lastActivityAt).toBe(timestamp);

      timestamp += 1_000;
      await fixture.control.get("/api/v1/projects");
      expect(fixture.server.lastActivityAt).toBe(timestamp);
    } finally {
      await fixture.close();
    }
  });

  it("holds the server open for an SSE client and starts idle time after disconnect", async () => {
    let timestamp = Date.parse("2026-08-15T00:00:00.000Z");
    const idleTimeoutMs = 1_000;
    const fixture = await startHttpFixture({
      now: () => timestamp,
      idleTimeoutMs,
      idleCheckIntervalMs: 5,
    });
    try {
      const bootstrap = await fixture.control.post<{ token: string }>("/api/v1/session/bootstrap", {});
      const exchange = await fetch(`${fixture.origin}/bootstrap?token=${bootstrap.token}`, { redirect: "manual" });
      const browser = fixture.browser(exchange);
      await browser.get("/api/v1/session");
      const pendingEvent = browser.nextEvent();
      await waitUntil(() => fixture.server.events.clientCount === 1);

      timestamp += idleTimeoutMs * 2;
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect((await fetch(`${fixture.origin}/health`)).status).toBe(200);

      fixture.server.events.publish({ scope: "service" });
      await expect(pendingEvent).resolves.toMatchObject({ scope: "service" });
      await waitUntil(() => fixture.server.events.clientCount === 0);
      const disconnectedAt = fixture.server.lastActivityAt;
      expect(disconnectedAt).toBe(timestamp);

      timestamp += idleTimeoutMs;
      await waitUntil(async () => {
        try {
          await fetch(`${fixture.origin}/health`);
          return false;
        } catch {
          return true;
        }
      });
    } finally {
      await fixture.close();
    }
  });

  it("preserves browser and CLI provenance and maps stale versions to 409", async () => {
    const fixture = await startHttpFixture();
    try {
      const controlBound = await fixture.control.post<{ project: { id: string } }>("/api/v1/projects/bind", {
        projectPath: fixture.projectPath,
        displayName: "Demo",
        idempotencyKey: "control-bind",
        sessionId: "session-control",
        cwd: fixture.projectPath,
      });
      const created = await fixture.control.post<{ task: { id: string; version: number } }>("/api/v1/tasks", {
        title: "CLI task",
        description: "",
        acceptanceCriteria: [],
        priority: "medium",
        idempotencyKey: "control-create",
        sessionId: "session-control",
        cwd: fixture.projectPath,
      });
      expect(controlBound.project.id).toBeTruthy();
      const detail = await fixture.control.get<{ auditEvents: Array<{ operation: string; source: string }> }>(`/api/v1/tasks/${created.task.id}`);
      expect(detail.auditEvents.find((event) => event.operation === "task.created")?.source).toBe("cli");

      const first = await fixture.control.request(`/api/v1/tasks/${created.task.id}`, {
        method: "PATCH",
        body: JSON.stringify({ expectedVersion: created.task.version, patch: { title: "Updated" } }),
      });
      expect(first.status).toBe(200);
      const stale = await fixture.control.request(`/api/v1/tasks/${created.task.id}`, {
        method: "PATCH",
        body: JSON.stringify({ expectedVersion: created.task.version, patch: { title: "Stale" } }),
      });
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({ error: { code: "VERSION_CONFLICT" } });
    } finally {
      await fixture.close();
    }
  });

  it("returns and persists a complete task detail after a browser attachment succeeds", async () => {
    const fixture = await startHttpFixture({ attachmentContents: "proof" });
    try {
      await fixture.control.post("/api/v1/projects/bind", {
        projectPath: fixture.projectPath,
        displayName: "Attachment project",
        idempotencyKey: "attachment-bind",
        sessionId: "attachment-session",
        cwd: fixture.projectPath,
      });
      const created = await fixture.control.post<{ task: { id: string } }>("/api/v1/tasks", {
        title: "Attachment contract",
        description: "Keep detail renderable",
        acceptanceCriteria: ["Attachment is visible"],
        priority: "medium",
        idempotencyKey: "attachment-create",
        sessionId: "attachment-session",
        cwd: fixture.projectPath,
      });
      const bootstrap = await fixture.control.post<{ token: string }>("/api/v1/session/bootstrap", {});
      const exchange = await fetch(`${fixture.origin}/bootstrap?token=${bootstrap.token}`, { redirect: "manual" });
      const browser = fixture.browser(exchange);
      const session = await browser.get<{ csrfToken: string }>("/api/v1/session");

      const detail = await browser.post<{
        taskId: string;
        sessions: unknown[];
        comments: unknown[];
        executionResults: unknown[];
        auditEvents: Array<{ operation: string; source: string }>;
        subtasks: unknown[];
        attachments: Array<{ id: string; taskId: string; name: string; size: number }>;
      }>(`/api/v1/tasks/${created.task.id}/attachments`, {}, session.csrfToken);

      expect(detail).toMatchObject({
        taskId: created.task.id,
        sessions: expect.any(Array),
        comments: [],
        executionResults: [],
        subtasks: [],
        attachments: [{
          id: expect.any(String),
          taskId: created.task.id,
          name: "selected-attachment.txt",
          size: 5,
        }],
      });
      expect(detail.auditEvents).toContainEqual(expect.objectContaining({
        operation: "attachment.added",
        source: "browser",
      }));

      const persisted = await browser.get<typeof detail>(`/api/v1/tasks/${created.task.id}`);
      expect(persisted.attachments).toEqual(detail.attachments);
      expect(persisted.subtasks).toEqual(detail.subtasks);
    } finally {
      await fixture.close();
    }
  });

  it("preserves a Git branch collision through HTTP and CLI", async () => {
    const fixture = await startHttpFixture();
    try {
      await writeFile(resolve(fixture.projectPath, "README.md"), "# collision fixture\n", "utf8");
      await execFileAsync("git", ["-C", fixture.projectPath, "add", "README.md"]);
      await execFileAsync("git", [
        "-C", fixture.projectPath,
        "-c", "user.name=Taskboard Test",
        "-c", "user.email=taskboard@example.invalid",
        "commit", "-m", "initial",
      ]);
      const bound = await fixture.control.post<{ project: { id: string } }>("/api/v1/projects/bind", {
        projectPath: fixture.projectPath,
        displayName: "Plugs",
        idempotencyKey: "collision-bind",
        sessionId: "collision-session",
        cwd: fixture.projectPath,
      });
      expect(bound.project.id).toBeTruthy();
      const created = await fixture.control.post<{ task: { id: string; key: string; version: number } }>("/api/v1/tasks", {
        title: "Collision task",
        description: "",
        acceptanceCriteria: [],
        priority: "medium",
        idempotencyKey: "collision-create",
        sessionId: "collision-session",
        cwd: fixture.projectPath,
      });
      expect(created.task.key).toBe("PLUGS-1");
      await execFileAsync("git", ["-C", fixture.projectPath, "branch", "task/plugs-1"]);

      const raw = await fixture.control.request(`/api/v1/tasks/${created.task.id}/start`, {
        method: "POST",
        body: JSON.stringify({
          expectedVersion: created.task.version,
          sessionId: "collision-session",
          cwd: fixture.projectPath,
          idempotencyKey: "collision-start-http",
        }),
      });
      const rawPayload = await raw.json();
      const descriptor = fixture.server.descriptor!;
      const cli = await runCli([
        "task", "start",
        "--task-id", created.task.id,
        "--expected-version", String(created.task.version),
        "--session-id", "collision-session",
        "--cwd", fixture.projectPath,
        "--idempotency-key", "collision-start-cli",
        "--json",
      ], {
        startOrReuse: async () => ({ status: "reused", descriptor }),
        stop: async () => undefined,
        request: (path, init) => fixture.control.request(path, init),
        readTextFile: async () => "",
        launchSystemBrowser: async () => undefined,
      });
      const expectedDetails = {
        branch: "task/plugs-1",
        destinationPath: resolve(dirname(fixture.projectPath), ".codex-taskboard-worktrees", "PLUGS-1"),
        taskId: created.task.id,
        taskKey: "PLUGS-1",
      };

      expect(raw.status).toBe(409);
      expect(rawPayload).toEqual({
        ok: false,
        error: {
          code: "GIT_BRANCH_COLLISION",
          message: "Task worktree branch already exists.",
          details: expectedDetails,
        },
      });
      expect(cli.exitCode).toBe(1);
      expect(JSON.parse(cli.stdout)).toEqual({
        ok: false,
        error: {
          code: "GIT_BRANCH_COLLISION",
          message: "Task worktree branch already exists.",
          details: expectedDetails,
        },
      });
      expect(cli.stderr).toBe("");
    } finally {
      await fixture.close();
    }
  });

  it("serves the same-origin UI only for GET and HEAD application requests", async () => {
    const fixture = await startHttpFixture();
    try {
      const get = await fetch(`${fixture.origin}/tasks/example`);
      expect(get.status).toBe(200);
      expect(get.headers.get("content-type")).toContain("text/html");
      expect(await get.text()).toContain("Taskboard test");

      const head = await fetch(`${fixture.origin}/settings`, { method: "HEAD" });
      expect(head.status).toBe(200);
      expect(await head.text()).toBe("");

      const post = await fetch(`${fixture.origin}/settings`, { method: "POST" });
      expect(post.status).toBe(405);
      expect(post.headers.get("allow")).toBe("GET, HEAD");
    } finally {
      await fixture.close();
    }
  });

  it("maps unexpected failures to a correlation ID without leaking error content", async () => {
    const root = await mkdtemp(join(tmpdir(), "taskboard-http-error-"));
    const logger = new SafeLogger({ directory: root });
    const application = {
      diagnostics: {
        snapshot() {
          throw new Error("D:/private/task secret-control-value");
        },
      },
    } as unknown as TaskboardApplication;
    const server = createTaskboardHttpServer({
      application,
      runtime: {
        pid: process.pid,
        instanceId: "error-instance",
        controlCredential: "error-control",
        startedAt: "2026-08-15T00:00:00.000Z",
      },
      uiHtml: "<!doctype html>",
      chooseFile: async () => null,
      logger,
    });
    try {
      const descriptor = await server.listen();
      const response = await fetch(`http://127.0.0.1:${descriptor.port}/api/v1/diagnostics`, {
        headers: {
          authorization: `Bearer ${descriptor.controlCredential}`,
          "x-taskboard-instance": descriptor.instanceId,
        },
      });
      const payload = await response.json() as { correlationId?: string };
      expect(response.status).toBe(500);
      expect(payload.correlationId).toMatch(/^[0-9a-f-]{36}$/);
      expect(JSON.stringify(payload)).not.toContain("D:/private");
      expect(JSON.stringify(payload)).not.toContain("secret-control-value");
      const log = await readFile(join(root, "taskboard.log"), "utf8");
      expect(log).not.toContain("D:/private");
      expect(log).not.toContain("secret-control-value");
    } finally {
      await server.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});
