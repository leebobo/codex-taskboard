import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createWorktree, detectProjectType } from "../src/index.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("project detection", () => {
  it("does not initialize Git for a directory project", async () => {
    const dir = await mkdtemp(join(tmpdir(), "taskboard-directory-"));
    roots.push(dir);
    expect(await detectProjectType(dir)).toBe("directory");
    await expect(createWorktree({
      projectPath: dir,
      taskId: "task-1",
      destinationPath: join(dir, "task-1"),
      baseRef: "HEAD"
    })).rejects.toThrow("GIT_PROJECT_REQUIRED");
    expect(await detectProjectType(dir)).toBe("directory");
  });
});
