// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "../src/app/App.js";
import type { SearchResult, TaskDetailSnapshot, TaskboardSnapshot } from "../src/api/types.js";
import { fixtureState } from "./fixtures.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

function detailState(taskId: string): TaskDetailSnapshot {
  return { taskId, sessions: [], comments: [], executionResults: [], auditEvents: [], subtasks: [] };
}

function projectState(projectId: "p1" | "p2"): TaskboardSnapshot {
  const state = fixtureState();
  state.projects = [
    { id: "p1", name: "first-project", path: "D:/first", type: "git", unreadCount: 0 },
    { id: "p2", name: "second-project", path: "D:/second", type: "git", unreadCount: 0 },
  ];
  state.selectedProjectId = projectId;
  state.columns = state.columns.map((column) => ({
    ...column,
    id: column.id.replace(/^p1/, projectId),
    projectId,
  }));
  state.tasks = state.tasks.map((task, index) => ({
    ...task,
    id: `${projectId}-task-${index === 0 ? "a" : "b"}`,
    key: `${projectId.toUpperCase()}-${index + 1}`,
    projectId,
    columnId: `${projectId}:${index === 0 ? "in_progress" : "in_review"}`,
    visualColumnId: `${projectId}:${index === 0 ? "in_progress" : "in_review"}`,
    title: `${projectId} task ${index === 0 ? "A" : "B"}`,
  }));
  state.selectedTask = null;
  return state;
}

const p2SearchResult: SearchResult = {
  taskId: "p2-task-a",
  taskKey: "P2-1",
  projectId: "p2",
  title: "p2 task A",
  projectName: "second-project",
  excerpt: "p2 search result",
  lifecycleState: "in_progress",
  priority: "high",
  labels: [],
  assignee: null,
  sessionStates: [],
  dueDate: null,
  unreadKinds: [],
  blockedBy: [],
  archived: false,
};

async function openP2SearchResult() {
  fireEvent.click(screen.getByRole("button", { name: "搜索" }));
  fireEvent.change(screen.getByRole("searchbox", { name: "全局搜索" }), { target: { value: "p2 task" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(120); });
  fireEvent.click(screen.getByRole("button", { name: /second-project \/ p2 task A/i }));
}

describe("Taskboard view ownership", () => {
  it("ignores a board detail success after navigating to another project", async () => {
    const oldDetail = deferred<TaskDetailSnapshot>();
    const freshDetail = deferred<TaskDetailSnapshot>();
    const api = {
      detail: vi.fn((taskId: string) => taskId === "p1-task-a" ? oldDetail.promise : freshDetail.promise),
      snapshot: vi.fn(async (projectId?: string) => projectId === "p2" ? projectState("p2") : projectState("p1")),
    };
    render(<App initialState={projectState("p1")} api={api as never} />);
    fireEvent.click(screen.getByRole("button", { name: /p1 task A/i }));
    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));
    await screen.findByRole("heading", { name: "p2 task A" });
    await act(async () => {
      oldDetail.resolve({
        ...detailState("p2-task-a"),
        comments: [{ id: "stale", author: "old request", body: "stale p1 payload", createdAt: "2026-08-16T00:00:00.000Z" }],
      });
    });
    fireEvent.click(screen.getByRole("button", { name: /p2 task A/i }));
    expect(screen.getByText("加载任务详情…")).toBeVisible();
    expect(screen.queryByText("stale p1 payload")).toBeNull();
    expect(screen.queryByRole("complementary", { name: "任务详情" })).toBeNull();
    await act(async () => { freshDetail.resolve(detailState("p2-task-a")); });
    expect(screen.getByRole("heading", { name: "p2 task A", level: 2 })).toBeVisible();
  });

  it("ignores a board detail failure after navigating to another project", async () => {
    const oldDetail = deferred<TaskDetailSnapshot>();
    const api = {
      detail: vi.fn(() => oldDetail.promise),
      snapshot: vi.fn(async (projectId?: string) => projectId === "p2" ? projectState("p2") : projectState("p1")),
    };
    render(<App initialState={projectState("p1")} api={api as never} />);
    fireEvent.click(screen.getByRole("button", { name: /p1 task A/i }));
    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));
    await screen.findByRole("heading", { name: "p2 task A" });
    await act(async () => { oldDetail.reject(new Error("stale p1 detail")); });
    expect(screen.getByRole("heading", { name: "p2 task A" })).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("stale p1 detail")).toBeNull();
  });

  it("keeps the latest board detail when requests resolve out of order", async () => {
    const detailA = deferred<TaskDetailSnapshot>();
    const detailB = deferred<TaskDetailSnapshot>();
    const api = {
      detail: vi.fn((taskId: string) => taskId === "p1-task-a" ? detailA.promise : detailB.promise),
      snapshot: vi.fn(),
    };
    render(<App initialState={projectState("p1")} api={api as never} />);
    fireEvent.click(screen.getByRole("button", { name: /p1 task A/i }));
    fireEvent.click(screen.getByRole("button", { name: /p1 task B/i }));
    await act(async () => { detailB.resolve(detailState("p1-task-b")); });
    expect(screen.getByRole("heading", { name: "p1 task B", level: 2 })).toBeVisible();
    await act(async () => { detailA.resolve(detailState("p1-task-a")); });
    expect(screen.getByRole("heading", { name: "p1 task B", level: 2 })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "p1 task A", level: 2 })).toBeNull();
  });

  it("loads fresh detail after closing and reopening the same board task", async () => {
    const freshDetail = deferred<TaskDetailSnapshot>();
    const initial = fixtureState();
    initial.tasks[0]!.title = "Reopened task";
    initial.selectedTask = {
      ...detailState("t1"),
      comments: [{ id: "cached", author: "cache", body: "cached detail", createdAt: "2026-08-16T00:00:00.000Z" }],
    };
    const api = { detail: vi.fn(() => freshDetail.promise), snapshot: vi.fn() };
    render(<App initialState={initial} api={api as never} />);

    expect(screen.getByText("cached detail")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "关闭详情" }));
    fireEvent.click(screen.getByRole("button", { name: /Reopened task/ }));

    expect(screen.getByText("加载任务详情…")).toBeVisible();
    expect(screen.queryByText("cached detail")).toBeNull();

    await act(async () => freshDetail.resolve({
      ...detailState("t1"),
      comments: [{ id: "fresh", author: "server", body: "fresh detail", createdAt: "2026-08-16T00:01:00.000Z" }],
    }));
    expect(screen.getByText("fresh detail")).toBeVisible();
  });

  it("ignores a stale search snapshot and detail after another project navigation", async () => {
    vi.useFakeTimers();
    const searchSnapshot = deferred<TaskboardSnapshot>();
    const searchDetail = deferred<TaskDetailSnapshot>();
    const api = {
      search: vi.fn(async () => [p2SearchResult]),
      snapshot: vi.fn((projectId?: string) => projectId === "p2" ? searchSnapshot.promise : Promise.resolve(projectState("p1"))),
      detail: vi.fn(() => searchDetail.promise),
    };
    render(<App initialState={projectState("p1")} api={api as never} />);
    await openP2SearchResult();
    fireEvent.click(screen.getByRole("button", { name: /first-project/ }));
    await act(async () => undefined);
    expect(screen.getByRole("heading", { name: "first-project" })).toBeVisible();
    await act(async () => {
      searchSnapshot.resolve(projectState("p2"));
      searchDetail.resolve(detailState("p2-task-a"));
    });
    expect(screen.getByRole("heading", { name: "first-project" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "p1 task A" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "p2 task A" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "任务详情" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ignores a stale search failure after another project navigation", async () => {
    vi.useFakeTimers();
    const searchSnapshot = deferred<TaskboardSnapshot>();
    const searchDetail = deferred<TaskDetailSnapshot>();
    const api = {
      search: vi.fn(async () => [p2SearchResult]),
      snapshot: vi.fn((projectId?: string) => projectId === "p2" ? searchSnapshot.promise : Promise.resolve(projectState("p1"))),
      detail: vi.fn(() => searchDetail.promise),
    };
    render(<App initialState={projectState("p1")} api={api as never} />);
    await openP2SearchResult();
    fireEvent.click(screen.getByRole("button", { name: /first-project/ }));
    await act(async () => undefined);
    expect(screen.getByRole("heading", { name: "first-project" })).toBeVisible();
    await act(async () => {
      searchSnapshot.resolve(projectState("p2"));
      searchDetail.reject(new Error("stale search detail"));
    });
    expect(screen.getByRole("heading", { name: "first-project" })).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("stale search detail")).toBeNull();
  });

  it("preserves a failed search navigation error when its SSE debounce is still pending", async () => {
    vi.useFakeTimers();
    const searchSnapshot = deferred<TaskboardSnapshot>();
    const searchDetail = deferred<TaskDetailSnapshot>();
    let invalidate: (() => void) | undefined;
    const api = {
      search: vi.fn(async () => [p2SearchResult]),
      snapshot: vi.fn()
        .mockImplementationOnce(() => searchSnapshot.promise)
        .mockImplementationOnce(() => Promise.resolve(projectState("p1"))),
      detail: vi.fn(() => searchDetail.promise),
      subscribe: vi.fn((listener: () => void) => {
        invalidate = listener;
        return vi.fn();
      }),
    };
    render(<App initialState={projectState("p1")} api={api as never} />);

    await openP2SearchResult();
    act(() => invalidate?.());
    await act(async () => { searchDetail.reject(new Error("search navigation unavailable")); });
    expect(screen.getByRole("alert")).toHaveTextContent("search navigation unavailable");

    await act(async () => { await vi.advanceTimersByTimeAsync(50); });

    expect(api.snapshot).toHaveBeenCalledTimes(2);
    expect(api.snapshot).toHaveBeenNthCalledWith(1, "p2");
    expect(api.snapshot).toHaveBeenNthCalledWith(2, "p1");
    expect(screen.getByRole("heading", { name: "p1 task A" })).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("search navigation unavailable");
  });

  it("keeps search detail closed when navigation settles and the same task is selected again", async () => {
    vi.useFakeTimers();
    const searchSnapshot = deferred<TaskboardSnapshot>();
    const closedDetail = deferred<TaskDetailSnapshot>();
    const freshDetail = deferred<TaskDetailSnapshot>();
    const api = {
      search: vi.fn(async () => [p2SearchResult]),
      snapshot: vi.fn(() => searchSnapshot.promise),
      detail: vi.fn()
        .mockImplementationOnce(() => closedDetail.promise)
        .mockImplementationOnce(() => freshDetail.promise),
    };
    render(<App initialState={projectState("p1")} api={api as never} />);

    await openP2SearchResult();
    fireEvent.click(screen.getByRole("button", { name: "关闭详情" }));
    await act(async () => {
      searchSnapshot.resolve(projectState("p2"));
      closedDetail.resolve({
        ...detailState("p2-task-a"),
        comments: [{ id: "closed", author: "closed request", body: "closed search payload", createdAt: "2026-08-16T00:00:00.000Z" }],
      });
    });

    expect(screen.getByRole("heading", { name: "second-project" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /p2 task A/i }));
    expect(screen.getByText("加载任务详情…")).toBeVisible();
    expect(screen.queryByText("closed search payload")).toBeNull();
    expect(screen.queryByRole("complementary", { name: "任务详情" })).toBeNull();
    await act(async () => { freshDetail.resolve(detailState("p2-task-a")); });
    expect(screen.getByRole("heading", { name: "p2 task A", level: 2 })).toBeVisible();
  });

  it("ignores a board detail response from a replaced API", async () => {
    const oldDetail = deferred<TaskDetailSnapshot>();
    const apiA = { detail: vi.fn(() => oldDetail.promise), snapshot: vi.fn() };
    const apiB = { detail: vi.fn(), snapshot: vi.fn() };
    const initialState = projectState("p1");
    const rendered = render(<App initialState={initialState} api={apiA as never} />);
    fireEvent.click(screen.getByRole("button", { name: /p1 task A/i }));
    rendered.rerender(<App initialState={initialState} api={apiB as never} />);
    await act(async () => { oldDetail.resolve(detailState("p1-task-a")); });
    expect(screen.getByRole("heading", { name: "first-project" })).toBeVisible();
    expect(screen.queryByRole("complementary", { name: "任务详情" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("settles navigation and its queued refresh after clearing detail for a non-board view", async () => {
    const pendingP2 = deferred<TaskboardSnapshot>();
    const api = {
      snapshot: vi.fn()
        .mockImplementationOnce(() => pendingP2.promise)
        .mockImplementationOnce(() => Promise.resolve(projectState("p2"))),
      detail: vi.fn(async (taskId: string) => detailState(taskId)),
    };
    render(<App initialState={projectState("p1")} api={api as never} />);

    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));
    fireEvent.click(screen.getByRole("button", { name: "全局搜索" }));
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await act(async () => { pendingP2.resolve(projectState("p2")); });
    fireEvent.click(screen.getByRole("button", { name: "任务看板" }));

    expect(screen.getByRole("heading", { name: "second-project" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "p2 task A" })).toBeVisible();
    expect(api.snapshot).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: /p2 task B/i }));
    expect(await screen.findByRole("heading", { name: "p2 task B", level: 2 })).toBeVisible();
  });
});
