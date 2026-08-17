// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import type { TaskboardSnapshot } from "../src/api/types.js";
import { createApiFixture } from "./api-fixture.js";
import { fixtureState } from "./fixtures.js";

afterEach(() => {
  cleanup();
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  vi.useRealTimers();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function setVisibility(value: DocumentVisibilityState): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, value });
  document.dispatchEvent(new Event("visibilitychange"));
}

function projectState(projectId: string, projectName: string, taskTitle: string): TaskboardSnapshot {
  const state = fixtureState();
  state.projects = [
    { id: "p1", name: "first-project", path: "D:/first", type: "git", unreadCount: 0 },
    { id: "p2", name: "second-project", path: "D:/second", type: "git", unreadCount: 0 },
  ];
  state.projects.find((project) => project.id === projectId)!.name = projectName;
  state.selectedProjectId = projectId;
  state.columns = state.columns.map((column) => ({
    ...column,
    id: column.id.replace("p1", projectId),
    projectId,
  }));
  state.tasks = [{
    ...state.tasks[0]!,
    id: `${projectId}-task`,
    key: `${projectId.toUpperCase()}-1`,
    projectId,
    columnId: `${projectId}:in_progress`,
    visualColumnId: `${projectId}:in_progress`,
    title: taskTitle,
  }];
  state.selectedTask = null;
  return state;
}

describe("Taskboard shell", () => {
  it("renders project navigation and standalone workspace controls", () => {
    render(<App initialState={fixtureState()} />);
    expect(screen.getByText("Codex Taskboard")).toBeVisible();
    expect(screen.getByRole("button", { name: /demo-project/ })).toBeVisible();
    expect(screen.getByRole("button", { name: "New task" })).toBeVisible();
    expect(within(screen.getByRole("navigation")).getByRole("status")).toBeVisible();
  });

  it("shows a usable basic detail instead of loading forever without an MCP client", async () => {
    const user = userEvent.setup();
    const state = fixtureState();
    state.selectedTask = null;
    const { container } = render(<App initialState={state} />);
    await user.click(within(container).getByRole("button", { name: /DEMO-2|完善备份合并/ }));
    expect(within(container).getByRole("complementary", { name: "Task inspector" })).toBeVisible();
    expect(within(container).queryByText("加载任务详情…")).toBeNull();
  });

  it("keeps the selected detail renderable after adding an attachment", async () => {
    const user = userEvent.setup();
    const state = fixtureState();
    const updatedDetail = {
      ...state.selectedTask!,
      attachments: [{
        id: "attachment-1",
        taskId: state.selectedTask!.taskId,
        name: "selected-attachment.txt",
        managedPath: "attachment-1.txt",
        mimeType: "text/plain",
        size: 5,
        checksum: "checksum",
        createdAt: "2026-08-17T00:00:00.000Z",
      }],
    };
    const addAttachment = vi.fn(async () => updatedDetail);
    const api = createApiFixture({ addAttachment });
    render(<App initialState={state} api={api} />);
    const inspector = screen.getByRole("complementary", { name: "Task inspector" });
    const addButton = Array.from(inspector.querySelectorAll("button"))
      .find((button) => button.querySelector(".lucide-paperclip"));
    expect(addButton).toBeDefined();

    await user.click(addButton!);

    expect(addAttachment).toHaveBeenCalledWith({ taskId: state.selectedTask!.taskId });
    expect(await within(inspector).findByText(/selected-attachment\.txt/)).toBeVisible();
    expect(within(inspector).getByText("implementation")).toBeVisible();
  });

  it("requires confirmation before moving a task to the recycle bin", async () => {
    const user = userEvent.setup();
    const api = { detail: vi.fn(async () => fixtureState().selectedTask!), softDelete: vi.fn() };
    render(<App initialState={fixtureState()} api={api as never} />);
    await user.click(screen.getByRole("button", { name: "移至回收站" }));
    expect(screen.getByRole("dialog", { name: "移至回收站" })).toBeVisible();
    expect(api.softDelete).not.toHaveBeenCalled();
  });

  it("coalesces SSE invalidations into a selected-project refresh", async () => {
    vi.useFakeTimers();
    let invalidate: (() => void) | undefined;
    const api = {
      snapshot: vi.fn(async () => fixtureState()),
      detail: vi.fn(async () => fixtureState().selectedTask!),
      subscribe: vi.fn((listener: () => void, connected: (value: boolean) => void) => {
        invalidate = listener;
        connected(true);
        return () => undefined;
      }),
    };
    render(<App initialState={fixtureState()} api={api as never} />);

    act(() => { invalidate?.(); invalidate?.(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });

    expect(api.snapshot).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("retains the live-update alert through fallback refresh until SSE reconnects", async () => {
    vi.useFakeTimers();
    let connection: ((connected: boolean) => void) | undefined;
    const api = {
      snapshot: vi.fn(async () => fixtureState()),
      detail: vi.fn(async () => fixtureState().selectedTask!),
      subscribe: vi.fn((_listener: () => void, changed: (connected: boolean) => void) => {
        connection = changed;
        return () => undefined;
      }),
    };
    render(<App initialState={fixtureState()} api={api as never} />);

    act(() => connection?.(false));
    expect(screen.getByRole("alert")).toHaveTextContent("Live updates disconnected");
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(api.snapshot).toHaveBeenCalledOnce();
    expect(screen.getByRole("alert")).toHaveTextContent("Live updates disconnected");
    act(() => connection?.(true));
    expect(screen.queryByText("Live updates disconnected")).toBeNull();
    vi.useRealTimers();
  });

  it("polls while a replacement stream is pending without reporting an intentional disconnect", async () => {
    vi.useFakeTimers();
    const unsubscribeA = vi.fn();
    const apiA = {
      snapshot: vi.fn(async () => fixtureState()),
      detail: vi.fn(async () => fixtureState().selectedTask!),
      subscribe: vi.fn((_listener: () => void, changed: (connected: boolean) => void) => {
        changed(true);
        return () => {
          unsubscribeA();
          changed(false);
        };
      }),
    };
    const apiB = {
      snapshot: vi.fn(async () => fixtureState()),
      detail: vi.fn(async () => fixtureState().selectedTask!),
      subscribe: vi.fn(() => vi.fn()),
    };
    const rendered = render(<App initialState={fixtureState()} api={apiA as never} />);
    await act(async () => undefined);

    rendered.rerender(<App initialState={fixtureState()} api={apiB as never} />);
    expect(unsubscribeA).toHaveBeenCalledOnce();
    expect(screen.queryByText("Live updates disconnected")).toBeNull();

    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(apiB.snapshot).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it("keeps one stream subscription while refreshing the currently selected task", async () => {
    vi.useFakeTimers();
    let invalidate: (() => void) | undefined;
    const state = fixtureState();
    const api = {
      snapshot: vi.fn(async () => state),
      detail: vi.fn(async (taskId: string) => ({ ...state.selectedTask!, taskId })),
      subscribe: vi.fn((listener: () => void, changed: (connected: boolean) => void) => {
        invalidate = listener;
        changed(true);
        return vi.fn();
      }),
    };
    render(<App initialState={state} api={api as never} />);

    fireEvent.click(screen.getByRole("button", { name: /打开任务 .*备份/ }));
    await act(async () => undefined);
    api.detail.mockClear();
    act(() => invalidate?.());
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });

    expect(api.subscribe).toHaveBeenCalledOnce();
    expect(api.snapshot).toHaveBeenCalledWith("p1");
    expect(api.detail).toHaveBeenCalledExactlyOnceWith("t2");
    vi.useRealTimers();
  });

  it("keeps the rendered board and task snapshot when fallback refresh fails", async () => {
    vi.useFakeTimers();
    let connection: ((connected: boolean) => void) | undefined;
    const api = {
      snapshot: vi.fn(async () => { throw new Error("refresh unavailable"); }),
      detail: vi.fn(async () => fixtureState().selectedTask!),
      subscribe: vi.fn((_listener: () => void, changed: (connected: boolean) => void) => {
        connection = changed;
        return vi.fn();
      }),
    };
    render(<App initialState={fixtureState()} api={api as never} />);

    act(() => connection?.(false));
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });

    expect(screen.getByRole("button", { name: /demo-project/ })).toBeVisible();
    expect(screen.getAllByText("DEMO-1")[0]).toBeVisible();
    expect(screen.getByText("Live updates disconnected")).toBeVisible();
    expect(screen.getByText("refresh unavailable")).toBeVisible();
    vi.useRealTimers();
  });

  it("does not let a delayed project refresh overwrite a newly selected project", async () => {
    vi.useFakeTimers();
    const pendingP1 = deferred<TaskboardSnapshot>();
    const pendingP2 = deferred<TaskboardSnapshot>();
    let invalidate: (() => void) | undefined;
    const api = {
      snapshot: vi.fn((projectId?: string) => projectId === "p2" ? pendingP2.promise : pendingP1.promise),
      detail: vi.fn(),
      subscribe: vi.fn((listener: () => void) => {
        invalidate = listener;
        return vi.fn();
      }),
    };
    render(<App initialState={projectState("p1", "first-project", "Initial p1 task")} api={api as never} />);

    act(() => invalidate?.());
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));
    await act(async () => { pendingP2.resolve(projectState("p2", "second-project", "Current p2 task")); });
    expect(screen.getByRole("heading", { name: "Current p2 task" })).toBeVisible();

    const staleMismatch = projectState("p1", "first-project", "Stale p1 task");
    staleMismatch.selectedProjectId = "p3";
    await act(async () => { pendingP1.resolve(staleMismatch); });
    expect(screen.getByRole("heading", { name: "Current p2 task" })).toBeVisible();
    expect(screen.queryByText("Stale p1 task")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("applies one fresh target snapshot for invalidations received during navigation", async () => {
    vi.useFakeTimers();
    const initialP2 = deferred<TaskboardSnapshot>();
    let invalidate: (() => void) | undefined;
    const api = {
      snapshot: vi.fn()
        .mockImplementationOnce(() => initialP2.promise)
        .mockImplementationOnce(() => Promise.resolve(projectState("p2", "second-project", "Fresh p2 task"))),
      detail: vi.fn(),
      subscribe: vi.fn((listener: () => void) => {
        invalidate = listener;
        return vi.fn();
      }),
    };
    render(<App initialState={projectState("p1", "first-project", "Initial p1 task")} api={api as never} />);

    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));
    act(() => invalidate?.());
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    await act(async () => { initialP2.resolve(projectState("p2", "second-project", "Initial p2 task")); });

    expect(api.snapshot).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("heading", { name: "Fresh p2 task" })).toBeVisible();
    expect(api.snapshot).toHaveBeenNthCalledWith(1, "p2");
    expect(api.snapshot).toHaveBeenNthCalledWith(2, "p2");
  });

  it("keeps navigation owned when a refresh follows a selected task", async () => {
    vi.useFakeTimers();
    const initial = projectState("p1", "first-project", "Initial p1 task");
    initial.selectedTask = { taskId: "p1-task", sessions: [], comments: [], executionResults: [], auditEvents: [], subtasks: [] };
    const pendingP2 = deferred<TaskboardSnapshot>();
    let invalidate: (() => void) | undefined;
    const api = {
      snapshot: vi.fn()
        .mockImplementationOnce(() => pendingP2.promise)
        .mockImplementationOnce(() => Promise.resolve(projectState("p2", "second-project", "Fresh p2 task"))),
      detail: vi.fn(),
      subscribe: vi.fn((listener: () => void) => {
        invalidate = listener;
        return vi.fn();
      }),
    };
    render(<App initialState={initial} api={api as never} />);

    act(() => invalidate?.());
    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    await act(async () => { pendingP2.resolve(projectState("p2", "second-project", "Initial p2 task")); });

    expect(api.snapshot).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("heading", { name: "Fresh p2 task" })).toBeVisible();
  });

  it("consumes the scheduled SSE debounce when manual refresh queues navigation follow-up", async () => {
    vi.useFakeTimers();
    const pendingP2 = deferred<TaskboardSnapshot>();
    let invalidate: (() => void) | undefined;
    const api = {
      snapshot: vi.fn()
        .mockImplementationOnce(() => pendingP2.promise)
        .mockImplementationOnce(() => Promise.resolve(projectState("p2", "second-project", "Fresh p2 task")))
        .mockImplementationOnce(() => Promise.resolve(projectState("p2", "second-project", "Unexpected third request"))),
      detail: vi.fn(),
      subscribe: vi.fn((listener: () => void) => {
        invalidate = listener;
        return vi.fn();
      }),
    };
    render(<App initialState={projectState("p1", "first-project", "Initial p1 task")} api={api as never} />);

    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));
    act(() => invalidate?.());
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await act(async () => { pendingP2.resolve(projectState("p2", "second-project", "Initial p2 task")); });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });

    expect(api.snapshot).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("heading", { name: "Fresh p2 task" })).toBeVisible();
  });

  it("coalesces SSE, manual, and fallback refreshes behind pending navigation", async () => {
    vi.useFakeTimers();
    const pendingP2 = deferred<TaskboardSnapshot>();
    let invalidate: (() => void) | undefined;
    const api = {
      snapshot: vi.fn()
        .mockImplementationOnce(() => pendingP2.promise)
        .mockImplementationOnce(() => Promise.resolve(projectState("p2", "second-project", "Fresh p2 task"))),
      detail: vi.fn(),
      subscribe: vi.fn((listener: () => void) => {
        invalidate = listener;
        return vi.fn();
      }),
    };
    render(<App initialState={projectState("p1", "first-project", "Initial p1 task")} api={api as never} />);

    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));
    act(() => invalidate?.());
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    await act(async () => { pendingP2.resolve(projectState("p2", "second-project", "Initial p2 task")); });

    expect(api.snapshot).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("heading", { name: "Fresh p2 task" })).toBeVisible();
    expect(api.snapshot).toHaveBeenNthCalledWith(1, "p2");
    expect(api.snapshot).toHaveBeenNthCalledWith(2, "p2");
  });

  it("keeps a navigation error when its queued refresh follows a failure", async () => {
    vi.useFakeTimers();
    const pendingP2 = deferred<TaskboardSnapshot>();
    let invalidate: (() => void) | undefined;
    const api = {
      snapshot: vi.fn()
        .mockImplementationOnce(() => pendingP2.promise)
        .mockImplementationOnce(() => Promise.resolve(projectState("p1", "first-project", "Fresh p1 task"))),
      detail: vi.fn(),
      subscribe: vi.fn((listener: () => void) => {
        invalidate = listener;
        return vi.fn();
      }),
    };
    render(<App initialState={projectState("p1", "first-project", "Initial p1 task")} api={api as never} />);

    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));
    act(() => invalidate?.());
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    await act(async () => { pendingP2.reject(new Error("p2 unavailable")); });

    expect(api.snapshot).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("heading", { name: "Fresh p1 task" })).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("p2 unavailable");
    expect(api.snapshot).toHaveBeenNthCalledWith(1, "p2");
    expect(api.snapshot).toHaveBeenNthCalledWith(2, "p1");
  });

  it("preserves a navigation error when failure settles before the SSE debounce", async () => {
    vi.useFakeTimers();
    const pendingP2 = deferred<TaskboardSnapshot>();
    let invalidate: (() => void) | undefined;
    const api = {
      snapshot: vi.fn()
        .mockImplementationOnce(() => pendingP2.promise)
        .mockImplementationOnce(() => Promise.resolve(projectState("p1", "first-project", "Fresh p1 task"))),
      detail: vi.fn(),
      subscribe: vi.fn((listener: () => void) => {
        invalidate = listener;
        return vi.fn();
      }),
    };
    render(<App initialState={projectState("p1", "first-project", "Initial p1 task")} api={api as never} />);

    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));
    act(() => invalidate?.());
    await act(async () => { pendingP2.reject(new Error("p2 unavailable")); });
    expect(screen.getByRole("alert")).toHaveTextContent("p2 unavailable");

    await act(async () => { await vi.advanceTimersByTimeAsync(50); });

    expect(api.snapshot).toHaveBeenCalledTimes(2);
    expect(api.snapshot).toHaveBeenNthCalledWith(1, "p2");
    expect(api.snapshot).toHaveBeenNthCalledWith(2, "p1");
    expect(screen.getByRole("heading", { name: "Fresh p1 task" })).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("p2 unavailable");
  });

  it("recovers one queued target refresh after hidden successful navigation without a subscription", async () => {
    const pendingP2 = deferred<TaskboardSnapshot>();
    const api = {
      snapshot: vi.fn()
        .mockImplementationOnce(() => pendingP2.promise)
        .mockImplementationOnce(() => Promise.resolve(projectState("p2", "second-project", "Fresh p2 task"))),
      detail: vi.fn(),
    };
    render(<App initialState={projectState("p1", "first-project", "Initial p1 task")} api={api as never} />);

    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));
    fireEvent.click(screen.getByRole("button", { name: /\u5237\u65b0/ }));
    act(() => setVisibility("hidden"));
    await act(async () => { pendingP2.resolve(projectState("p2", "second-project", "Initial p2 task")); });

    expect(api.snapshot).toHaveBeenCalledOnce();
    expect(screen.getByRole("heading", { name: "Initial p2 task" })).toBeVisible();
    await act(async () => { setVisibility("visible"); });

    expect(api.snapshot).toHaveBeenCalledTimes(2);
    expect(api.snapshot).toHaveBeenNthCalledWith(2, "p2");
    expect(screen.getByRole("heading", { name: "Fresh p2 task" })).toBeVisible();
  });

  it("recovers one displayed-project refresh after hidden failed navigation without a subscription", async () => {
    const pendingP2 = deferred<TaskboardSnapshot>();
    const api = {
      snapshot: vi.fn()
        .mockImplementationOnce(() => pendingP2.promise)
        .mockImplementationOnce(() => Promise.resolve(projectState("p1", "first-project", "Fresh p1 task"))),
      detail: vi.fn(),
    };
    render(<App initialState={projectState("p1", "first-project", "Initial p1 task")} api={api as never} />);

    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));
    fireEvent.click(screen.getByRole("button", { name: /\u5237\u65b0/ }));
    act(() => setVisibility("hidden"));
    await act(async () => { pendingP2.reject(new Error("p2 unavailable")); });

    expect(api.snapshot).toHaveBeenCalledOnce();
    expect(screen.getByRole("heading", { name: "Initial p1 task" })).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("p2 unavailable");
    await act(async () => { setVisibility("visible"); });

    expect(api.snapshot).toHaveBeenCalledTimes(2);
    expect(api.snapshot).toHaveBeenNthCalledWith(2, "p1");
    expect(screen.getByRole("heading", { name: "Fresh p1 task" })).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("p2 unavailable");
  });

  it("preserves a navigation error when its recovery snapshot has the wrong project", async () => {
    vi.useFakeTimers();
    const pendingP2 = deferred<TaskboardSnapshot>();
    const recoveryMismatch = projectState("p1", "first-project", "Wrong recovery task");
    recoveryMismatch.selectedProjectId = "p3";
    let invalidate: (() => void) | undefined;
    const api = {
      snapshot: vi.fn()
        .mockImplementationOnce(() => pendingP2.promise)
        .mockImplementationOnce(() => Promise.resolve(recoveryMismatch)),
      detail: vi.fn(),
      subscribe: vi.fn((listener: () => void) => {
        invalidate = listener;
        return vi.fn();
      }),
    };
    render(<App initialState={projectState("p1", "first-project", "Initial p1 task")} api={api as never} />);

    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));
    act(() => invalidate?.());
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    await act(async () => { pendingP2.reject(new Error("p2 unavailable")); });

    expect(api.snapshot).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert")).toHaveTextContent("p2 unavailable");
    expect(screen.getByRole("heading", { name: "Initial p1 task" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Wrong recovery task" })).toBeNull();
  });

  it("reports a mismatched navigation snapshot without replacing the current board", async () => {
    const mismatched = projectState("p1", "first-project", "Mismatched task");
    mismatched.selectedProjectId = "p3";
    const api = {
      snapshot: vi.fn(async () => mismatched),
      detail: vi.fn(),
    };
    render(<App initialState={projectState("p1", "first-project", "Initial p1 task")} api={api as never} />);

    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Expected project p2 but received p3.");
    expect(screen.getByRole("heading", { name: "Initial p1 task", level: 3 })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Mismatched task" })).toBeNull();
  });

  it("reports an active refresh snapshot mismatch without replacing the board", async () => {
    vi.useFakeTimers();
    const mismatch = projectState("p1", "first-project", "Mismatched refresh task");
    mismatch.selectedProjectId = "p2";
    let invalidate: (() => void) | undefined;
    const api = {
      snapshot: vi.fn(async () => mismatch),
      detail: vi.fn(),
      subscribe: vi.fn((listener: () => void) => {
        invalidate = listener;
        return vi.fn();
      }),
    };
    render(<App initialState={projectState("p1", "first-project", "Initial p1 task")} api={api as never} />);

    act(() => invalidate?.());
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });

    expect(screen.getByRole("alert")).toHaveTextContent("Expected project p1 but received p2.");
    expect(screen.getByRole("heading", { name: "Initial p1 task" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Mismatched refresh task" })).toBeNull();
  });

  it("reports an active refresh detail mismatch without replacing the board", async () => {
    vi.useFakeTimers();
    const initial = projectState("p1", "first-project", "Initial p1 task");
    initial.selectedTask = { taskId: "p1-task", sessions: [], comments: [], executionResults: [], auditEvents: [], subtasks: [] };
    let invalidate: (() => void) | undefined;
    const api = {
      snapshot: vi.fn(async () => projectState("p1", "first-project", "Mismatched detail task")),
      detail: vi.fn(async () => ({ taskId: "other-task", sessions: [], comments: [], executionResults: [], auditEvents: [], subtasks: [] })),
      subscribe: vi.fn((listener: () => void) => {
        invalidate = listener;
        return vi.fn();
      }),
    };
    render(<App initialState={initial} api={api as never} />);

    act(() => invalidate?.());
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });

    expect(screen.getByRole("alert")).toHaveTextContent("Expected task p1-task but received other-task.");
    expect(screen.getByRole("heading", { name: "Initial p1 task", level: 3 })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Mismatched detail task" })).toBeNull();
  });

  it("refuses an old task selection while project navigation is pending", async () => {
    const pendingP2 = deferred<TaskboardSnapshot>();
    const api = {
      snapshot: vi.fn(() => pendingP2.promise),
      detail: vi.fn(),
    };
    render(<App initialState={projectState("p1", "first-project", "Initial p1 task")} api={api as never} />);

    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));
    fireEvent.click(screen.getByRole("button", { name: "打开任务 Initial p1 task" }));
    await act(async () => { pendingP2.resolve(projectState("p2", "second-project", "Current p2 task")); });

    expect(screen.getByRole("heading", { name: "Current p2 task" })).toBeVisible();
    expect(api.detail).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "Initial p1 task" })).toBeNull();
  });

  it("ignores delayed task detail after the selected project changes", async () => {
    vi.useFakeTimers();
    const staleDetail = deferred<NonNullable<TaskboardSnapshot["selectedTask"]>>();
    let invalidate: (() => void) | undefined;
    const initial = projectState("p1", "first-project", "Initial p1 task");
    initial.selectedTask = {
      taskId: "p1-task",
      sessions: [],
      comments: [],
      executionResults: [],
      auditEvents: [],
      subtasks: [],
    };
    const api = {
      snapshot: vi.fn((projectId?: string) => Promise.resolve(projectId === "p2"
        ? projectState("p2", "second-project", "Current p2 task")
        : projectState("p1", "first-project", "Refreshed p1 task"))),
      detail: vi.fn(() => staleDetail.promise),
      subscribe: vi.fn((listener: () => void) => {
        invalidate = listener;
        return vi.fn();
      }),
    };
    render(<App initialState={initial} api={api as never} />);

    act(() => invalidate?.());
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));
    await act(async () => undefined);
    await act(async () => { staleDetail.resolve({ ...initial.selectedTask!, taskId: "p2-task" }); });

    expect(screen.getByRole("heading", { name: "Current p2 task" })).toBeVisible();
    expect(screen.queryByText("Refreshed p1 task")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not show a delayed project-refresh error after another project loads", async () => {
    vi.useFakeTimers();
    const pendingP1 = deferred<TaskboardSnapshot>();
    const pendingP2 = deferred<TaskboardSnapshot>();
    let invalidate: (() => void) | undefined;
    const api = {
      snapshot: vi.fn((projectId?: string) => projectId === "p2" ? pendingP2.promise : pendingP1.promise),
      detail: vi.fn(),
      subscribe: vi.fn((listener: () => void) => {
        invalidate = listener;
        return vi.fn();
      }),
    };
    render(<App initialState={projectState("p1", "first-project", "Initial p1 task")} api={api as never} />);

    act(() => invalidate?.());
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));
    await act(async () => { pendingP2.resolve(projectState("p2", "second-project", "Current p2 task")); });
    await act(async () => { pendingP1.reject(new Error("stale p1 failure")); });

    expect(screen.getByRole("heading", { name: "Current p2 task" })).toBeVisible();
    expect(screen.queryByText("stale p1 failure")).toBeNull();
  });

  it("does not let an older concurrent refresh overwrite a newer response", async () => {
    vi.useFakeTimers();
    const older = deferred<TaskboardSnapshot>();
    const newer = deferred<TaskboardSnapshot>();
    let invalidate: (() => void) | undefined;
    const api = {
      snapshot: vi.fn()
        .mockImplementationOnce(() => older.promise)
        .mockImplementationOnce(() => newer.promise),
      detail: vi.fn(),
      subscribe: vi.fn((listener: () => void) => {
        invalidate = listener;
        return vi.fn();
      }),
    };
    render(<App initialState={projectState("p1", "first-project", "Initial state")} api={api as never} />);

    act(() => invalidate?.());
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    act(() => invalidate?.());
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    await act(async () => { newer.resolve(projectState("p1", "first-project", "Newest response")); });
    expect(screen.getByRole("heading", { name: "Newest response" })).toBeVisible();

    await act(async () => { older.resolve(projectState("p1", "first-project", "Older response")); });
    expect(screen.getByRole("heading", { name: "Newest response" })).toBeVisible();
    expect(screen.queryByText("Older response")).toBeNull();
  });

  it("keeps the latest project choice when navigation requests resolve out of order", async () => {
    const pendingP1 = deferred<TaskboardSnapshot>();
    const pendingP2 = deferred<TaskboardSnapshot>();
    const api = {
      snapshot: vi.fn((projectId?: string) => projectId === "p2" ? pendingP2.promise : pendingP1.promise),
      detail: vi.fn(),
    };
    render(<App initialState={projectState("p1", "first-project", "Initial p1 task")} api={api as never} />);

    fireEvent.click(screen.getByRole("button", { name: /second-project/ }));
    fireEvent.click(screen.getByRole("button", { name: /first-project/ }));
    await act(async () => { pendingP1.resolve(projectState("p1", "first-project", "Latest p1 choice")); });
    expect(screen.getByRole("heading", { name: "Latest p1 choice" })).toBeVisible();

    await act(async () => { pendingP2.resolve(projectState("p2", "second-project", "Stale p2 choice")); });
    expect(screen.getByRole("heading", { name: "Latest p1 choice" })).toBeVisible();
    expect(screen.queryByText("Stale p2 choice")).toBeNull();
  });

  it("ignores an in-flight refresh from a replaced API", async () => {
    vi.useFakeTimers();
    const pendingA = deferred<TaskboardSnapshot>();
    let invalidateA: (() => void) | undefined;
    const apiA = {
      snapshot: vi.fn(() => pendingA.promise),
      detail: vi.fn(),
      subscribe: vi.fn((listener: () => void) => {
        invalidateA = listener;
        return vi.fn();
      }),
    };
    const apiB = {
      snapshot: vi.fn(() => new Promise<TaskboardSnapshot>(() => undefined)),
      detail: vi.fn(),
      subscribe: vi.fn(() => vi.fn()),
    };
    const rendered = render(<App initialState={projectState("p1", "first-project", "Current API state")} api={apiA as never} />);

    act(() => invalidateA?.());
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    rendered.rerender(<App initialState={projectState("p1", "first-project", "Current API state")} api={apiB as never} />);
    await act(async () => { pendingA.resolve(projectState("p1", "first-project", "Stale API state")); });

    expect(screen.getByRole("heading", { name: "Current API state" })).toBeVisible();
    expect(screen.queryByText("Stale API state")).toBeNull();
  });
});
