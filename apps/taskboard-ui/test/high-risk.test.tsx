// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ConfirmationDialog } from "../src/components/ConfirmationDialog.js";

it("requires the exact confirmation token for a destructive action", async () => {
  const user = userEvent.setup();
  const confirm = vi.fn();
  render(<ConfirmationDialog open title="永久删除" impact={{ summary: "永久删除 2 个任务", paths: ["D:/demo"], branches: [], worktrees: [], taskCount: 2, irreversible: true }} confirmationToken="DELETE 2" onCancel={vi.fn()} onConfirm={confirm} />);
  const button = screen.getByRole("button", { name: "确认永久删除" });
  expect(button).toBeDisabled();
  await user.type(screen.getByLabelText("确认文本"), "DELETE 2");
  expect(button).toBeEnabled();
});

it("supports a precise reversible archive confirmation", () => {
  render(<ConfirmationDialog open title="归档任务" confirmLabel="确认归档" impact={{ summary: "归档 2 个任务", paths: [], branches: [], worktrees: [], taskCount: 2, irreversible: false }} confirmationToken="ARCHIVE 2" onCancel={vi.fn()} onConfirm={vi.fn()} />);
  expect(screen.getByRole("button", { name: "确认归档" })).toBeDisabled();
});
