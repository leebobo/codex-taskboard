// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import { createApiFixture } from "./api-fixture.js";
import { fixtureState } from "./fixtures.js";

afterEach(cleanup);

it("updates planning fields with the selected task optimistic version", async () => {
  const user = userEvent.setup();
  const api = createApiFixture();
  render(<App initialState={fixtureState()} api={api} />);
  await user.click(screen.getByRole("button", { name: "Edit task" }));
  await user.clear(screen.getByLabelText("Title"));
  await user.type(screen.getByLabelText("Title"), "Renamed task");
  await user.clear(screen.getByLabelText("Acceptance criteria"));
  await user.type(screen.getByLabelText("Acceptance criteria"), " First line \n\n Second line ");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(api.updateTask).toHaveBeenCalledWith(expect.objectContaining({
    taskId: "t1", expectedVersion: 2,
    patch: expect.objectContaining({ title: "Renamed task", acceptanceCriteria: ["First line", "Second line"] }),
  })));
});

it("excludes the edited task from relationship selectors", async () => {
  const user = userEvent.setup();
  const state = fixtureState();
  render(<App initialState={state} api={createApiFixture()} />);
  await user.click(screen.getByRole("button", { name: "Edit task" }));
  const parent = screen.getByLabelText("Parent task");
  expect(within(parent).queryByRole("option", { name: new RegExp(state.tasks[0]!.key) })).toBeNull();
  expect(within(parent).getByRole("option", { name: new RegExp(state.tasks[1]!.key) })).toBeVisible();
});

it("keeps edit values and shows the API error after a failed update", async () => {
  const user = userEvent.setup();
  const api = createApiFixture({ updateTask: vi.fn(async () => { throw new Error("version conflict"); }) });
  render(<App initialState={fixtureState()} api={api} />);
  await user.click(screen.getByRole("button", { name: "Edit task" }));
  await user.clear(screen.getByLabelText("Title"));
  await user.type(screen.getByLabelText("Title"), "Unsaved rename");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("version conflict");
  expect(screen.getByLabelText("Title")).toHaveValue("Unsaved rename");
});

it("returns to detail mode when another task is selected while editing", async () => {
  const user = userEvent.setup();
  const state = fixtureState();
  render(<App initialState={state} api={createApiFixture()} />);
  await user.click(screen.getByRole("button", { name: "Edit task" }));
  await user.click(screen.getByRole("button", { name: `打开任务 ${state.tasks[1]!.title}` }));
  expect(await screen.findByRole("button", { name: "Edit task" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
});
