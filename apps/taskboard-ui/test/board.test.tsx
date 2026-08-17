// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Board } from "../src/components/Board.js";
import { fixtureState } from "./fixtures.js";

it("offers keyboard movement without bypassing the review gate", async () => {
  const user = userEvent.setup();
  const state = fixtureState();
  render(<Board columns={state.columns} tasks={state.tasks} selectedTaskId={null} onSelect={vi.fn()} onMove={vi.fn()} />);
  await user.click(screen.getAllByRole("button", { name: "移动任务" })[0]!);
  await user.click(screen.getByRole("menuitem", { name: "待验收" }));
  expect(screen.getByText("需要完整的验收证据")).toBeVisible();
});

it("keeps every project column visible when the board has no tasks", () => {
  const state = fixtureState();
  const { container } = render(<Board columns={state.columns} tasks={[]} selectedTaskId={null} onSelect={vi.fn()} onMove={vi.fn()} />);
  expect(container.querySelectorAll(".board-column")).toHaveLength(state.columns.length);
});

it("shows both the associated-session count and active state on a task card", () => {
  const state = fixtureState();
  render(<Board columns={state.columns} tasks={state.tasks} selectedTaskId={null} onSelect={vi.fn()} onMove={vi.fn()} />);
  expect(screen.getAllByTitle("2 个关联会话，1 个运行中").at(-1)).toHaveTextContent("2 · 1 运行中");
  expect(screen.getAllByTitle("1 个关联会话，1 个等待中").at(-1)).toHaveTextContent("1 · 1 等待中");
});
