// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

import { RecycleBinView } from "../src/components/RecycleBinView.js";
import { fixtureState } from "./fixtures.js";

it("offers one explicit action to empty a non-empty recycle bin", async () => {
  const user = userEvent.setup();
  const empty = vi.fn();
  render(<RecycleBinView tasks={[{ ...fixtureState().tasks[0]!, deletedAt: new Date().toISOString() }]} onRestore={vi.fn()} onPurge={vi.fn()} onEmpty={empty} />);
  await user.click(screen.getByRole("button", { name: "清空回收站" }));
  expect(empty).toHaveBeenCalledOnce();
});
