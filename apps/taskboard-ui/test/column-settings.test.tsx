// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

import { ColumnSettings } from "../src/components/ColumnSettings.js";
import { fixtureState } from "./fixtures.js";

it("adds, renames, reorders, and hides board columns", async () => {
  const user = userEvent.setup();
  const create = vi.fn();
  const update = vi.fn();
  const reorder = vi.fn();
  render(<ColumnSettings columns={fixtureState().columns} onCreate={create} onUpdate={update} onReorder={reorder} />);

  await user.type(screen.getByRole("textbox", { name: "新列名称" }), "Blocked");
  await user.click(screen.getByRole("button", { name: "添加列" }));
  expect(create).toHaveBeenCalledWith("Blocked");

  const name = screen.getByRole("textbox", { name: "列名称 待处理" });
  await user.clear(name);
  await user.type(name, "Backlog");
  await user.tab();
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ id: "p1:todo" }), expect.objectContaining({ name: "Backlog" }));

  await user.click(screen.getByRole("button", { name: "隐藏列 待处理" }));
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ id: "p1:todo" }), expect.objectContaining({ hidden: true }));
  await user.click(screen.getByRole("button", { name: "下移列 待处理" }));
  expect(reorder).toHaveBeenCalledWith(expect.objectContaining({ id: "p1:todo" }), 1);
});
