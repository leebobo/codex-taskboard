// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskDetail } from "../src/components/TaskDetail.js";
import { fixtureState } from "./fixtures.js";

afterEach(cleanup);

it("shows multiple session purposes and explicit stale state", () => {
  const state = fixtureState();
  render(<TaskDetail task={state.tasks[0]!} detail={state.selectedTask!} onClose={vi.fn()} onAccept={vi.fn()} onReject={vi.fn()} />);
  expect(screen.getByText("implementation")).toBeVisible();
  expect(screen.getByText("review")).toBeVisible();
  expect(screen.getByText("状态未知")).toBeVisible();
});

it("marks one task read from detail", async () => {
  const user = userEvent.setup();
  const state = fixtureState();
  const markRead = vi.fn();
  render(<TaskDetail task={state.tasks[0]!} detail={state.selectedTask!} onClose={vi.fn()} onAccept={vi.fn()} onReject={vi.fn()} onMarkRead={markRead} />);
  await user.click(screen.getByRole("button", { name: "标记当前任务为已读" }));
  expect(markRead).toHaveBeenCalledOnce();
});

it("closes a stale review decision when the task lifecycle changes", async () => {
  const user = userEvent.setup();
  const state = fixtureState();
  const reviewTask = state.tasks[1]!;
  const detail = { ...state.selectedTask!, taskId: reviewTask.id };
  const actions = { onClose: vi.fn(), onAccept: vi.fn(), onReject: vi.fn() };
  const view = render(<TaskDetail task={reviewTask} detail={detail} {...actions} />);
  await user.click(screen.getByRole("button", { name: "驳回" }));
  expect(screen.getByLabelText("驳回原因")).toBeVisible();

  view.rerender(<TaskDetail
    task={{ ...reviewTask, lifecycleState: "in_progress", version: reviewTask.version + 1 }}
    detail={detail}
    {...actions}
  />);

  expect(screen.queryByLabelText("驳回原因")).not.toBeInTheDocument();
});
