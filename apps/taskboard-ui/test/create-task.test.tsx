// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import { createApiFixture } from "./api-fixture.js";
import { fixtureState } from "./fixtures.js";

afterEach(cleanup);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => { resolve = accept; });
  return { promise, resolve };
}

it("creates a task from the persistent inspector", async () => {
  const user = userEvent.setup();
  const api = createApiFixture();
  render(<App initialState={fixtureState()} api={api} />);
  await user.click(screen.getByRole("button", { name: "New task" }));
  await user.type(screen.getByLabelText("Title"), "Standalone browser mode");
  await user.type(screen.getByLabelText("Acceptance criteria"), " Opens without MCP \n\nCLI updates the board ");
  await user.type(screen.getByLabelText("Labels"), " browser \n\n standalone ");
  await user.click(screen.getByRole("button", { name: "Create task" }));
  await waitFor(() => expect(api.createTask).toHaveBeenCalledWith(expect.objectContaining({
    projectId: "p1", title: "Standalone browser mode",
    acceptanceCriteria: ["Opens without MCP", "CLI updates the board"], labels: ["browser", "standalone"],
  })));
});

it("keeps create values and shows the API error after a failed submission", async () => {
  const user = userEvent.setup();
  const api = createApiFixture({ createTask: vi.fn(async () => { throw new Error("create unavailable"); }) });
  render(<App initialState={fixtureState()} api={api} />);
  await user.click(screen.getByRole("button", { name: "New task" }));
  await user.type(screen.getByLabelText("Title"), "Keep this title");
  await user.click(screen.getByRole("button", { name: "Create task" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("create unavailable");
  expect(screen.getByLabelText("Title")).toHaveValue("Keep this title");
});

it("uses an inspector form instead of opening a nested dialog", async () => {
  const user = userEvent.setup();
  render(<App initialState={fixtureState()} api={createApiFixture()} />);
  await user.click(screen.getByRole("button", { name: "New task" }));
  expect(screen.getByRole("complementary", { name: "Task inspector" })).toContainElement(screen.getByRole("form", { name: "Create task" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("does not replace a newly selected project with a delayed create response", async () => {
  const user = userEvent.setup();
  const initial = fixtureState();
  initial.projects.push({ id: "p2", name: "second-project", path: "D:/second", type: "git", unreadCount: 0 });
  const target = fixtureState();
  target.projects = initial.projects;
  target.selectedProjectId = "p2";
  target.columns = [];
  target.tasks = [];
  target.selectedTask = null;
  const pending = deferred<ReturnType<typeof fixtureState>>();
  const api = createApiFixture({ createTask: vi.fn(() => pending.promise), snapshot: vi.fn(async (projectId?: string) => projectId === "p2" ? target : fixtureState()) });
  render(<App initialState={initial} api={api} />);
  await user.click(screen.getByRole("button", { name: "New task" }));
  await user.type(screen.getByLabelText("Title"), "Delayed create");
  await user.click(screen.getByRole("button", { name: "Create task" }));
  await user.click(screen.getByRole("button", { name: "second-project" }));
  expect(await screen.findByRole("heading", { name: "second-project" })).toBeVisible();
  await act(async () => pending.resolve(fixtureState()));
  expect(screen.getByRole("heading", { name: "second-project" })).toBeVisible();
});

it("keeps a same-project task selected when an abandoned create resolves", async () => {
  const user = userEvent.setup();
  const initial = fixtureState();
  initial.tasks[1]!.title = "Selected after create";
  const pending = deferred<ReturnType<typeof fixtureState>>();
  const api = createApiFixture({ createTask: vi.fn(() => pending.promise) });
  render(<App initialState={initial} api={api} />);

  await user.click(screen.getByRole("button", { name: "New task" }));
  await user.type(screen.getByLabelText("Title"), "Abandoned create");
  await user.click(screen.getByRole("button", { name: "Create task" }));
  await user.click(screen.getByRole("button", { name: "Close inspector" }));
  await user.click(screen.getByRole("button", { name: /Selected after create/ }));
  expect(await screen.findByRole("heading", { name: "Selected after create", level: 2 })).toBeVisible();

  await act(async () => pending.resolve(fixtureState()));

  expect(screen.getByRole("heading", { name: "Selected after create", level: 2 })).toBeVisible();
});
