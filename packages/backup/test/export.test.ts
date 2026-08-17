import { describe, expect, it } from "vitest";

import { exportBackup, readBackup } from "../src/index.js";
import { backupData } from "./fixtures.js";

describe("backup export", () => {
  it("exports metadata and attachments but no source checkout", async () => {
    const archive = await exportBackup({
      data: backupData(),
      attachmentFiles: new Map([["attachment-1", new TextEncoder().encode("notes")]]),
      createdAt: "2026-08-14T00:00:00.000Z"
    });
    const parsed = await readBackup(archive);

    expect(parsed.manifest.format).toBe("codex-taskboard-backup");
    expect(parsed.manifest.formatVersion).toBe(1);
    expect(parsed.data.projects).toHaveLength(1);
    expect(parsed.attachments.get("attachment-1")).toEqual(new TextEncoder().encode("notes"));
    expect(parsed.entryNames.some((name) => /repository|worktrees|\.git\//i.test(name))).toBe(false);
  });

  it("rejects a corrupted attachment before returning data", async () => {
    const archive = await exportBackup({
      data: backupData(),
      attachmentFiles: new Map([["attachment-1", new TextEncoder().encode("notes")]])
    });
    archive[archive.length - 10] = archive[archive.length - 10]! ^ 0xff;
    await expect(readBackup(archive)).rejects.toThrow();
  });
});
