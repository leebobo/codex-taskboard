// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TaskboardHttpClient } from "../src/api/http-client.js";
import type { EventSourceLike } from "../src/api/event-stream.js";
import type { BrowserCreateTaskInput, UpdateTaskInput } from "../src/api/types.js";
import { fixtureState } from "./fixtures.js";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const createInput: BrowserCreateTaskInput = {
  projectId: "p1",
  title: "Standalone browser mode",
  description: "Local UI",
  acceptanceCriteria: ["Opens without MCP"],
  priority: "high",
  executionMode: "worktree",
  idempotencyKey: "create-1",
};

const updateInput: UpdateTaskInput = {
  taskId: "t1",
  expectedVersion: 2,
  patch: { title: "Renamed" },
};

function clientReturning(status: number, body: unknown): TaskboardHttpClient {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(json({ ok: true, data: { csrfToken: "csrf-1" } }))
    .mockResolvedValueOnce(json(body, status));
  return new TaskboardHttpClient({ fetch: fetcher as typeof fetch });
}

class ControlledEventSource implements EventSourceLike {
  static instances: ControlledEventSource[] = [];
  readonly close = vi.fn();
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  private listener?: (event: MessageEvent<string>) => void;

  constructor(readonly url: string) { ControlledEventSource.instances.push(this); }
  addEventListener(_type: string, listener: (event: MessageEvent<string>) => void) { this.listener = listener; }
  open() { this.onopen?.(new Event("open")); }
  error() { this.onerror?.(new Event("error")); }
}

function setVisibility(value: DocumentVisibilityState): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, value });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  ControlledEventSource.instances = [];
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("TaskboardHttpClient", () => {
  it("does not rebind the default browser fetch to the client instance", async () => {
    const receivers: unknown[] = [];
    vi.stubGlobal("fetch", function (this: unknown) {
      receivers.push(this);
      if (this !== undefined) throw new TypeError("Illegal invocation");
      return Promise.resolve(json({ ok: true, data: fixtureState() }));
    });
    const client = new TaskboardHttpClient();

    await expect(client.snapshot()).resolves.toEqual(fixtureState());
    expect(receivers).toEqual([undefined]);
  });

  it("loads CSRF once, unwraps data, and sends it on mutations", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(json({ ok: true, data: { csrfToken: "csrf-1" } }))
      .mockResolvedValueOnce(json({ ok: true, data: { task: { id: "t1" }, project: { id: "p1" } } }))
      .mockResolvedValueOnce(json({ ok: true, data: fixtureState() }));
    const client = new TaskboardHttpClient({ fetch: fetcher as typeof fetch });

    await expect(client.createTask(createInput)).resolves.toEqual(fixtureState());
    expect(fetcher.mock.calls[1]?.[1]).toMatchObject({
      method: "POST",
      headers: expect.objectContaining({ "x-taskboard-csrf": "csrf-1" }),
    });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("surfaces stable 409 errors", async () => {
    const client = clientReturning(409, { ok: false, error: { code: "VERSION_CONFLICT", message: "stale" } });

    await expect(client.updateTask(updateInput)).rejects.toMatchObject({ code: "VERSION_CONFLICT", status: 409 });
  });

  it("keeps URL task identifiers out of strict mutation bodies", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(json({ ok: true, data: { csrfToken: "csrf-1" } }))
      .mockImplementation(() => Promise.resolve(json({ ok: true, data: fixtureState() })));
    const client = new TaskboardHttpClient({ fetch: fetcher as typeof fetch });

    await client.moveTask({ taskId: "t1", targetColumnId: "p1:todo", expectedVersion: 2 });
    await client.acceptReview({ taskId: "t1", expectedVersion: 2, note: "Approved", confirmationToken: "ACCEPT DEMO-1" });
    await client.rejectReview({ taskId: "t1", expectedVersion: 2, reason: "Needs work" });
    await client.duplicateTask({ taskId: "t1", mode: "copy", idempotencyKey: "copy-1" });
    await client.softDelete({ taskId: "t1", expectedVersion: 2 });
    await client.restoreTask({ taskId: "t1", expectedVersion: 2 });

    expect(fetcher.mock.calls.slice(1).map(([path, request]) => [path, JSON.parse(String((request as RequestInit).body))])).toEqual([
      ["/api/v1/tasks/t1/move", { targetColumnId: "p1:todo", expectedVersion: 2 }],
      ["/api/v1/tasks/t1/review/accept", { expectedVersion: 2, note: "Approved", confirmationToken: "ACCEPT DEMO-1" }],
      ["/api/v1/tasks/t1/review/reject", { expectedVersion: 2, reason: "Needs work" }],
      ["/api/v1/tasks/t1/duplicate", { mode: "copy", idempotencyKey: "copy-1" }],
      ["/api/v1/tasks/t1/delete", { expectedVersion: 2 }],
      ["/api/v1/tasks/t1/restore", { expectedVersion: 2 }],
    ]);
  });

  it("serializes every remaining path-derived mutation with its strict body", async () => {
    const fetcher = vi.fn((path: string) => Promise.resolve(json(path === "/api/v1/session"
      ? { ok: true, data: { csrfToken: "csrf-1" } }
      : path === "/api/v1/tasks/t1" ? { ok: true, data: { task: { projectId: "p1" } } }
      : { ok: true, data: fixtureState() })));
    const client = new TaskboardHttpClient({ fetch: fetcher as typeof fetch });

    await client.updateTask(updateInput);
    await client.preparePurge({ taskId: "t1" });
    await client.addAttachment({ taskId: "t1" });
    await client.updateColumn({ columnId: "c1", expectedVersion: 2, name: "Next" });
    await client.reorderColumn({ columnId: "c1", expectedVersion: 2, targetPosition: 1 });

    const bodies = (fetcher.mock.calls as unknown as Array<[string, RequestInit]>)
      .filter(([, request]) => Boolean(request.body))
      .map(([path, request]) => [path, JSON.parse(String(request.body))]);
    expect(bodies).toContainEqual(["/api/v1/tasks/t1", { expectedVersion: 2, patch: { title: "Renamed" } }]);
    expect(bodies).toContainEqual(["/api/v1/tasks/t1/purge/prepare", {}]);
    expect(bodies).toContainEqual(["/api/v1/tasks/t1/attachments", {}]);
    expect(bodies).toContainEqual(["/api/v1/columns/c1", { expectedVersion: 2, name: "Next" }]);
    expect(bodies).toContainEqual(["/api/v1/columns/c1/reorder", { expectedVersion: 2, targetPosition: 1 }]);
  });

  it("owns heartbeat timers across visibility, stream, cleanup, and disconnect transitions", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn((path: string) => Promise.resolve(json({ ok: true, data: path === "/api/v1/session" ? { csrfToken: "csrf-1" } : {} })));
    const client = new TaskboardHttpClient({ fetch: fetcher as typeof fetch, EventSource: ControlledEventSource, heartbeatIntervalMs: 100 });

    await client.connect();
    await vi.advanceTimersByTimeAsync(100);
    expect(fetcher.mock.calls.map(([path]) => path)).toEqual(["/api/v1/session", "/api/v1/session/heartbeat"]);

    setVisibility("hidden");
    await vi.advanceTimersByTimeAsync(200);
    expect(fetcher).toHaveBeenCalledTimes(2);

    const connectionChanges = vi.fn();
    const cleanupStream = client.subscribe(vi.fn(), connectionChanges);
    const stream = ControlledEventSource.instances[0]!;
    stream.open();
    await vi.advanceTimersByTimeAsync(100);
    expect(fetcher.mock.calls.at(-1)?.[0]).toBe("/api/v1/session/heartbeat");

    stream.error();
    const fetchCountAfterError = fetcher.mock.calls.length;
    await vi.advanceTimersByTimeAsync(200);
    expect(fetcher).toHaveBeenCalledTimes(fetchCountAfterError);
    expect(connectionChanges.mock.calls.map(([connected]) => connected)).toEqual([true, false]);

    cleanupStream();
    expect(stream.close).toHaveBeenCalledOnce();
    client.disconnect();
    setVisibility("visible");
    await vi.advanceTimersByTimeAsync(200);
    expect(fetcher).toHaveBeenCalledTimes(fetchCountAfterError);
  });

  it("ignores delayed callbacks from a replaced stream", async () => {
    vi.useFakeTimers();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    const fetcher = vi.fn((path: string) => Promise.resolve(json({ ok: true, data: path === "/api/v1/session" ? { csrfToken: "csrf-1" } : {} })));
    const client = new TaskboardHttpClient({ fetch: fetcher as typeof fetch, EventSource: ControlledEventSource, heartbeatIntervalMs: 100 });
    await client.connect();

    const changesA = vi.fn();
    const changesB = vi.fn();
    const cleanupA = client.subscribe(vi.fn(), changesA);
    const streamA = ControlledEventSource.instances[0]!;
    streamA.open();
    client.subscribe(vi.fn(), changesB);
    const streamB = ControlledEventSource.instances[1]!;
    streamB.open();

    cleanupA();
    streamA.error();
    streamA.open();
    await vi.advanceTimersByTimeAsync(100);
    expect(fetcher.mock.calls.map(([path]) => path)).toEqual(["/api/v1/session", "/api/v1/session/heartbeat"]);
    expect(changesA.mock.calls.map(([connected]) => connected)).toEqual([true]);
    expect(changesB.mock.calls.map(([connected]) => connected)).toEqual([true]);

    client.disconnect();
    expect(streamB.close).toHaveBeenCalledOnce();
  });

  it("ignores delayed stream callbacks after disconnect", async () => {
    vi.useFakeTimers();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    const fetcher = vi.fn((path: string) => Promise.resolve(json({ ok: true, data: path === "/api/v1/session" ? { csrfToken: "csrf-1" } : {} })));
    const client = new TaskboardHttpClient({ fetch: fetcher as typeof fetch, EventSource: ControlledEventSource, heartbeatIntervalMs: 100 });
    await client.connect();

    const changes = vi.fn();
    client.subscribe(vi.fn(), changes);
    const stream = ControlledEventSource.instances[0]!;
    stream.open();
    client.disconnect();
    const fetchCount = fetcher.mock.calls.length;

    stream.error();
    stream.open();
    await vi.advanceTimersByTimeAsync(200);
    expect(fetcher).toHaveBeenCalledTimes(fetchCount);
    expect(changes.mock.calls.map(([connected]) => connected)).toEqual([true]);
    expect(stream.close).toHaveBeenCalledOnce();
  });
});
