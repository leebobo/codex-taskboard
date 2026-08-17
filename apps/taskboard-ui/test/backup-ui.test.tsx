// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BackupDialog } from "../src/components/BackupDialog.js";

it("shows conflict-copy results after incremental import", async () => {
  const user = userEvent.setup();
  render(<BackupDialog open onClose={vi.fn()} onExport={vi.fn()} onPrepareImport={vi.fn(async () => ({ selectionId: "selection", confirmationToken: "MERGE 2026-08-14", fileName: "backup.zip", summary: { tasks: 10 } }))} onConfirmImport={vi.fn(async () => ({ added: 3, skipped: 8, conflictCopies: 2, remappedRelationships: 5, attachmentFailures: [] }))} />);
  await user.click(screen.getByRole("button", { name: "导入备份" }));
  await user.type(await screen.findByLabelText("备份合并确认文本"), "MERGE 2026-08-14");
  await user.click(screen.getByRole("button", { name: "确认增量合并" }));
  expect(await screen.findByText("冲突副本：2")).toBeVisible();
});
