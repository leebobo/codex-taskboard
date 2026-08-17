// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import { createApiFixture } from "./api-fixture.js";
import { fixtureState } from "./fixtures.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

it("keeps navigation, board, and inspector visible at desktop width", () => {
  render(<App initialState={fixtureState()} api={createApiFixture()} />);
  expect(screen.getByRole("navigation")).toBeVisible();
  expect(screen.getByRole("region", { name: "Task board" })).toBeVisible();
  expect(screen.getByRole("complementary", { name: "Task inspector" })).toBeVisible();
});

it("places service status and project binding in navigation", () => {
  render(<App initialState={fixtureState()} api={createApiFixture()} />);
  const navigation = screen.getByRole("navigation");
  expect(within(navigation).getByRole("button", { name: "Bind project" })).toBeVisible();
  expect(within(navigation).getByRole("status")).toBeVisible();
  expect(within(screen.getByRole("banner", { name: "Workspace toolbar" })).queryByRole("status")).toBeNull();
});

it("makes collapsed narrow navigation inert and provides a close control", async () => {
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: query === "(max-width: 899px)",
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
  const user = userEvent.setup();
  render(<App initialState={fixtureState()} api={createApiFixture()} />);
  const navigation = screen.getByRole("navigation", { hidden: true });
  const toggle = screen.getByRole("button", { name: "Open project navigation" });
  expect(navigation).toHaveAttribute("aria-hidden", "true");
  expect(navigation).toHaveAttribute("inert");
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  await user.click(toggle);

  expect(navigation).not.toHaveAttribute("aria-hidden");
  expect(navigation).not.toHaveAttribute("inert");
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  await user.click(within(navigation).getByRole("button", { name: "Close project navigation" }));

  expect(navigation).toHaveAttribute("aria-hidden", "true");
  expect(navigation).toHaveAttribute("inert");
  expect(toggle).toHaveAttribute("aria-expanded", "false");
});

it("leaves the current project unchanged when project binding is cancelled", async () => {
  const user = userEvent.setup();
  const snapshot = vi.fn(async () => fixtureState());
  const api = createApiFixture({ bindProject: vi.fn(async () => ({ cancelled: true as const })), snapshot });
  render(<App initialState={fixtureState()} api={api} />);
  await user.click(screen.getByRole("button", { name: "Bind project" }));
  expect(snapshot).not.toHaveBeenCalled();
  expect(screen.getByRole("heading", { name: "demo-project" })).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("selects and refreshes a newly bound project", async () => {
  const user = userEvent.setup();
  const bound = fixtureState();
  bound.projects.push({ id: "p2", name: "bound-project", path: "D:/bound", type: "git", unreadCount: 0 });
  bound.selectedProjectId = "p2";
  bound.columns = [];
  bound.tasks = [];
  bound.selectedTask = null;
  const snapshot = vi.fn(async () => bound);
  const bindProject = vi.fn(async () => bound);
  const api = createApiFixture({ bindProject, snapshot });
  render(<App initialState={fixtureState()} api={api} />);
  await user.click(screen.getByRole("button", { name: "Bind project" }));
  await waitFor(() => expect(snapshot).toHaveBeenCalledWith("p2"));
  expect(bindProject).toHaveBeenCalledWith({ idempotencyKey: expect.any(String) });
  expect(await screen.findByRole("heading", { name: "bound-project" })).toBeVisible();
});

it("ignores a successful bind from a replaced API", async () => {
  const user = userEvent.setup();
  const pending = deferred<ReturnType<typeof fixtureState>>();
  const bound = fixtureState();
  bound.projects.push({ id: "p2", name: "stale-bound-project", path: "D:/stale", type: "git", unreadCount: 0 });
  bound.selectedProjectId = "p2";
  bound.tasks = [];
  bound.columns = [];
  bound.selectedTask = null;
  const apiA = createApiFixture({ bindProject: vi.fn(() => pending.promise), snapshot: vi.fn(async () => bound) });
  const apiB = createApiFixture();
  const initial = fixtureState();
  const rendered = render(<App initialState={initial} api={apiA} />);

  await user.click(screen.getByRole("button", { name: "Bind project" }));
  rendered.rerender(<App initialState={initial} api={apiB} />);
  await act(async () => pending.resolve(bound));

  expect(screen.getByRole("heading", { name: "demo-project" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "stale-bound-project" })).toBeNull();
});

it("ignores a failed bind from a replaced API", async () => {
  const user = userEvent.setup();
  const pending = deferred<ReturnType<typeof fixtureState>>();
  const apiA = createApiFixture({ bindProject: vi.fn(() => pending.promise) });
  const apiB = createApiFixture();
  const initial = fixtureState();
  const rendered = render(<App initialState={initial} api={apiA} />);

  await user.click(screen.getByRole("button", { name: "Bind project" }));
  rendered.rerender(<App initialState={initial} api={apiB} />);
  await act(async () => pending.reject(new Error("stale bind failure")));

  expect(screen.queryByRole("alert")).toBeNull();
});
