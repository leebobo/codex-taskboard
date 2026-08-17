// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { BindProjectButton } from "../src/components/BindProjectButton.js";
import type { TaskboardSnapshot } from "../src/api/types.js";
import { createApiFixture } from "./api-fixture.js";
import { fixtureState } from "./fixtures.js";

afterEach(cleanup);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

it("ignores a successful bind after unmount", async () => {
  const user = userEvent.setup();
  const pending = deferred<TaskboardSnapshot>();
  const onBound = vi.fn();
  const onError = vi.fn();
  const api = createApiFixture({ bindProject: vi.fn(() => pending.promise) });
  const rendered = render(<BindProjectButton api={api} onBound={onBound} onError={onError} />);

  await user.click(screen.getByRole("button", { name: "Bind project" }));
  rendered.unmount();
  await act(async () => pending.resolve(fixtureState()));

  expect(onBound).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
});

it("ignores a failed bind after unmount", async () => {
  const user = userEvent.setup();
  const pending = deferred<TaskboardSnapshot>();
  const onBound = vi.fn();
  const onError = vi.fn();
  const api = createApiFixture({ bindProject: vi.fn(() => pending.promise) });
  const rendered = render(<BindProjectButton api={api} onBound={onBound} onError={onError} />);

  await user.click(screen.getByRole("button", { name: "Bind project" }));
  rendered.unmount();
  await act(async () => pending.reject(new Error("chooser unavailable")));

  expect(onBound).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
});
