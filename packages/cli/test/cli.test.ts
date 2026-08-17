import { describe, expect, it, vi } from "vitest";

import type { RuntimeDescriptor } from "../../local-app/src/runtime.js";
import { TaskboardControlClient } from "../src/client.js";
import { runCli, type CliDependencies } from "../src/main.js";

const runtimeDescriptor: RuntimeDescriptor = {
  pid: 4242,
  port: 43123,
  instanceId: "instance-1",
  controlCredential: "control-secret",
  startedAt: "2026-08-15T00:00:00.000Z",
};

function response(data: unknown = { value: true }, status = 200): Response {
  return new Response(JSON.stringify(status >= 400
    ? data
    : { ok: true, data }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function dependencies(overrides: Partial<CliDependencies> = {}): CliDependencies {
  return {
    startOrReuse: async () => ({ status: "reused", descriptor: runtimeDescriptor }),
    stop: async () => undefined,
    request: async () => response(),
    readTextFile: async () => "",
    launchSystemBrowser: async () => undefined,
    ...overrides,
  };
}

describe("TaskboardControlClient", () => {
  it("authenticates loopback requests without exposing credentials in the URL", async () => {
    const fetcher = vi.fn(async () => response());
    const client = new TaskboardControlClient(runtimeDescriptor, fetcher);
    await client.request("/api/v1/projects", { headers: { accept: "application/json" } });
    expect(fetcher).toHaveBeenCalledWith("http://127.0.0.1:43123/api/v1/projects", expect.objectContaining({
      headers: expect.objectContaining({
        accept: "application/json",
        authorization: "Bearer control-secret",
        "x-taskboard-instance": "instance-1",
      }),
    }));
  });
});

describe("runCli", () => {
  it("prints one JSON error and returns nonzero", async () => {
    const failingDependencies = dependencies({
      request: async () => new Response(JSON.stringify({
        ok: false,
        error: { code: "TASK_NOT_FOUND", message: "missing" },
      }), { status: 404, headers: { "content-type": "application/json" } }),
    });
    const result = await runCli(["task", "get", "--task-id", "missing", "--json"], failingDependencies);
    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, error: { code: "TASK_NOT_FOUND" } });
    expect(result.stdout.trim().split("\n")).toHaveLength(1);
    expect(result.stderr).toBe("");
  });

  it("starts or reuses the runtime, mints a bootstrap, and optionally launches it", async () => {
    const launch = vi.fn(async () => undefined);
    const request = vi.fn(async () => response({ token: "bootstrap-once" }));
    const result = await runCli(["open", "--system-browser", "--json"], dependencies({ request, launchSystemBrowser: launch }));
    expect(request).toHaveBeenCalledWith("/api/v1/session/bootstrap", expect.objectContaining({ method: "POST" }));
    expect(launch).toHaveBeenCalledWith("http://127.0.0.1:43123/bootstrap?token=bootstrap-once");
    expect(JSON.parse(result.stdout)).toEqual({
      ok: true,
      data: {
        url: "http://127.0.0.1:43123/bootstrap?token=bootstrap-once",
        status: "reused",
        pid: 4242,
        port: 43123,
      },
    });
    expect(result.stdout).not.toContain("control-secret");
  });

  it("returns the bootstrap URL without launching a system browser by default", async () => {
    const launch = vi.fn(async () => undefined);
    const result = await runCli(["open", "--json"], dependencies({
      request: async () => response({ token: "bootstrap-once" }),
      launchSystemBrowser: launch,
    }));
    expect(result.exitCode).toBe(0);
    expect(launch).not.toHaveBeenCalled();
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: true,
      data: { url: "http://127.0.0.1:43123/bootstrap?token=bootstrap-once" },
    });
  });

  it.each([
    [["project", "list", "--json"], "GET", "/api/v1/projects", undefined],
    [["project", "get", "--project-id", "project one", "--json"], "GET", "/api/v1/projects/project%20one", undefined],
    [["task", "list", "--project-id", "p/1", "--json"], "GET", "/api/v1/tasks?projectId=p%2F1", undefined],
    [["task", "get", "--task-id", "task one", "--json"], "GET", "/api/v1/tasks/task%20one", undefined],
    [["diagnose", "--json"], "GET", "/api/v1/diagnostics", undefined],
  ])("maps query command %# to HTTP", async (argv, method, path, body) => {
    const request = vi.fn(async () => response({ items: [] }));
    const result = await runCli(argv as string[], dependencies({ request }));
    expect(result.exitCode).toBe(0);
    expect(request).toHaveBeenCalledWith(path, expect.objectContaining({ method, ...(body ? { body } : {}) }));
  });

  it.each([
    [
      ["project", "bind", "--project-path", "D:/repo", "--display-name", "Repo", "--session-id", "s1", "--cwd", "D:/repo", "--idempotency-key", "bind-1", "--json"],
      "/api/v1/projects/bind",
      { projectPath: "D:/repo", displayName: "Repo", sessionId: "s1", cwd: "D:/repo", idempotencyKey: "bind-1" },
    ],
    [
      ["task", "create", "--session-id", "s1", "--cwd", "D:/repo", "--title", "Title", "--description", "Description", "--acceptance-criterion", "First", "--acceptance-criterion", "Second", "--priority", "high", "--parent-task-id", "parent", "--idempotency-key", "create-1", "--json"],
      "/api/v1/tasks",
      { sessionId: "s1", cwd: "D:/repo", title: "Title", description: "Description", acceptanceCriteria: ["First", "Second"], priority: "high", parentTaskId: "parent", idempotencyKey: "create-1" },
    ],
    [
      ["task", "start", "--task-id", "t1", "--expected-version", "2", "--session-id", "s1", "--cwd", "D:/repo", "--base-ref", "main", "--idempotency-key", "start-1", "--json"],
      "/api/v1/tasks/t1/start",
      { expectedVersion: 2, sessionId: "s1", cwd: "D:/repo", baseRef: "main", idempotencyKey: "start-1" },
    ],
    [
      ["task", "progress", "--task-id", "t1", "--expected-version", "3", "--session-id", "s1", "--cwd", "D:/repo", "--summary", "Working", "--state", "active", "--idempotency-key", "progress-1", "--json"],
      "/api/v1/tasks/t1/progress",
      { expectedVersion: 3, sessionId: "s1", cwd: "D:/repo", summary: "Working", state: "active", idempotencyKey: "progress-1" },
    ],
    [
      ["task", "comment", "--task-id", "t1", "--session-id", "s1", "--cwd", "D:/repo", "--body", "Note", "--idempotency-key", "comment-1", "--json"],
      "/api/v1/tasks/t1/comments",
      { sessionId: "s1", cwd: "D:/repo", body: "Note", idempotencyKey: "comment-1" },
    ],
    [
      ["session", "update", "--task-id", "t1", "--expected-version", "4", "--session-id", "s1", "--cwd", "D:/repo", "--summary", "Reviewing", "--state", "waiting_input", "--purpose", "review", "--idempotency-key", "session-1", "--json"],
      "/api/v1/tasks/t1/session",
      { expectedVersion: 4, sessionId: "s1", cwd: "D:/repo", summary: "Reviewing", state: "waiting_input", purpose: "review", idempotencyKey: "session-1" },
    ],
    [
      ["attention", "request", "--task-id", "t1", "--expected-version", "5", "--session-id", "s1", "--cwd", "D:/repo", "--kind", "permission_required", "--message", "Approve", "--idempotency-key", "attention-1", "--json"],
      "/api/v1/tasks/t1/attention",
      { expectedVersion: 5, sessionId: "s1", cwd: "D:/repo", kind: "permission_required", message: "Approve", idempotencyKey: "attention-1" },
    ],
  ])("maps mutation command %# to HTTP", async (argv, path, expectedBody) => {
    const request = vi.fn(async (_path: string, _init?: RequestInit) => response({ task: { id: "t1" } }));
    const result = await runCli(argv as string[], dependencies({ request }));
    expect(result.exitCode).toBe(0);
    expect(request).toHaveBeenCalledWith(path, expect.objectContaining({
      method: "POST",
      headers: { "content-type": "application/json" },
    }));
    const init = request.mock.calls[0]?.[1];
    expect(JSON.parse(String(init?.body))).toEqual(expectedBody);
  });

  it("validates a complete review evidence file before submitting", async () => {
    const request = vi.fn(async (_path: string, _init?: RequestInit) => response({ task: { id: "t1" } }));
    const evidence = {
      completed: "Implemented CLI",
      filesChanged: ["packages/cli/src/main.ts"],
      verification: [{ command: "npm test", result: "passed" }],
      risks: ["None known"],
      acceptanceSteps: ["Run open --json"],
    };
    const result = await runCli([
      "review", "submit", "--task-id", "t1", "--expected-version", "6",
      "--session-id", "s1", "--cwd", "D:/repo", "--idempotency-key", "review-1",
      "--input", "D:/temp/review.json", "--json",
    ], dependencies({ request, readTextFile: async () => JSON.stringify(evidence) }));
    expect(result.exitCode).toBe(0);
    expect(request).toHaveBeenCalledWith("/api/v1/tasks/t1/review", expect.objectContaining({ method: "POST" }));
    const init = request.mock.calls[0]?.[1];
    expect(JSON.parse(String(init?.body))).toEqual({
      sessionId: "s1",
      cwd: "D:/repo",
      expectedVersion: 6,
      idempotencyKey: "review-1",
      evidence,
    });
  });

  it("does not send an invalid review evidence file", async () => {
    const request = vi.fn(async () => response());
    const result = await runCli([
      "review", "submit", "--task-id", "t1", "--expected-version", "6",
      "--session-id", "s1", "--cwd", "D:/repo", "--idempotency-key", "review-1",
      "--input", "D:/temp/review.json", "--json",
    ], dependencies({ request, readTextFile: async () => JSON.stringify({ completed: "partial" }) }));
    expect(result.exitCode).toBe(2);
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, error: { code: "CLI_INPUT_INVALID" } });
    expect(request).not.toHaveBeenCalled();
  });

  it("stops without starting a runtime", async () => {
    const startOrReuse = vi.fn(async () => ({ status: "reused" as const, descriptor: runtimeDescriptor }));
    const stop = vi.fn(async () => undefined);
    const result = await runCli(["stop", "--json"], dependencies({ startOrReuse, stop }));
    expect(result.exitCode).toBe(0);
    expect(stop).toHaveBeenCalledOnce();
    expect(startOrReuse).not.toHaveBeenCalled();
    expect(JSON.parse(result.stdout)).toEqual({ ok: true, data: { stopped: true } });
  });

  it("returns diagnostic text on stderr without corrupting JSON stdout", async () => {
    const result = await runCli(["status", "--json"], dependencies({
      startOrReuse: async () => { throw new Error("RUNTIME_START_TIMEOUT"); },
    }));
    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, error: { code: "RUNTIME_START_TIMEOUT" } });
    expect(result.stderr).toContain("RUNTIME_START_TIMEOUT");
  });
});
