// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SearchView } from "../src/components/SearchView.js";

afterEach(cleanup);

it("searches explicit summaries across projects", async () => {
  const user = userEvent.setup();
  const select = vi.fn();
  render(<SearchView onSearch={vi.fn(async () => [{ taskId: "t1", taskKey: "DEMO-1", projectId: "p1", title: "Deploy fix", projectName: "demo-project", excerpt: "waiting permission", lifecycleState: "in_progress" as const, priority: "high" as const, labels: ["release"], assignee: "Lin", sessionStates: ["waiting_permission"], dueDate: null, unreadKinds: ["permission_required" as const], blockedBy: [], archived: false }])} onSelect={select} />);
  await user.type(screen.getByRole("searchbox"), "permission");
  await user.click(await screen.findByText("demo-project / Deploy fix"));
  expect(select).toHaveBeenCalledWith(expect.objectContaining({ taskId: "t1", projectId: "p1" }));
});

it("filters global results and exposes unread state", async () => {
  const user = userEvent.setup();
  render(<SearchView onSearch={vi.fn(async () => [
    { taskId: "t1", taskKey: "DEMO-1", projectId: "p1", title: "Needs input", projectName: "demo", excerpt: "permission", lifecycleState: "in_progress" as const, priority: "high" as const, labels: [], assignee: null, sessionStates: ["waiting_permission"], dueDate: null, unreadKinds: ["permission_required" as const], blockedBy: [], archived: false },
    { taskId: "t2", taskKey: "DEMO-2", projectId: "p1", title: "Quiet task", projectName: "demo", excerpt: "permission docs", lifecycleState: "todo" as const, priority: "low" as const, labels: [], assignee: null, sessionStates: [], dueDate: null, unreadKinds: [], blockedBy: [], archived: false }
  ])} onSelect={vi.fn()} />);
  await user.type(screen.getByRole("searchbox"), "permission");
  expect(await screen.findByText("demo / Quiet task")).toBeVisible();
  await user.click(screen.getByRole("checkbox", { name: "仅未读" }));
  expect(screen.getByText("1 条未读")).toBeVisible();
  expect(screen.queryByText("demo / Quiet task")).toBeNull();
});
