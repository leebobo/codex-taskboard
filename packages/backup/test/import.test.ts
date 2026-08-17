import { describe, expect, it } from "vitest";

import { importIncremental } from "../src/index.js";
import { backupData } from "./fixtures.js";

describe("incremental import", () => {
  it("adds missing records and skips identical records", async () => {
    const local = backupData();
    const imported = backupData();
    imported.tasks.push({
      ...imported.tasks[0]!,
      id: "task-2",
      title: "Second task"
    });

    const result = await importIncremental({ local, imported, createId: (kind, id) => `${kind}-copy-${id}` });
    expect(result.report.added.tasks).toBe(1);
    expect(result.report.skipped.tasks).toBe(1);
    expect(result.data.tasks.map((task) => task.id)).toContain("task-2");
  });

  it("does not expose partially merged data when commit fails", async () => {
    const local = backupData();
    const imported = backupData();
    imported.tasks.push({ ...imported.tasks[0]!, id: "task-2", title: "Second" });
    await expect(importIncremental({
      local,
      imported,
      createId: (kind, id) => `${kind}-copy-${id}`,
      commit: async () => { throw new Error("database commit failed"); }
    })).rejects.toThrow("database commit failed");
    expect(local.tasks).toHaveLength(1);
  });
});
