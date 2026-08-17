import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { buildMergeCommand, createWorktree, scanRepository } from "../src/index.js";
import { makeGitRepository } from "./helpers.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("Git worktrees", () => {
  it("creates a task-derived branch and worktree without shell interpolation", async () => {
    const root = await mkdtemp(join(tmpdir(), "taskboard-git-"));
    roots.push(root);
    const repository = await makeGitRepository(root);
    const destination = join(root, "worktrees", "DEMO-42");
    const result = await createWorktree({
      projectPath: repository,
      taskId: "DEMO-42 Strange title",
      destinationPath: destination,
      baseRef: "HEAD"
    });

    expect(result.branch).toBe("task/demo-42-strange-title");
    expect(result.path).toBe(destination);
    expect((await scanRepository(repository)).worktrees.map((item) => item.path)).toContain(destination);
  });

  it("shows but does not execute a merge command", () => {
    expect(buildMergeCommand({ branch: "task/demo-42", targetBranch: "main" }))
      .toBe("git switch main && git merge -- task/demo-42");
  });

  it("reports a dirty worktree", async () => {
    const root = await mkdtemp(join(tmpdir(), "taskboard-dirty-"));
    roots.push(root);
    const repository = await makeGitRepository(root);
    await writeFile(join(repository, "untracked.txt"), "dirty", "utf8");
    expect((await scanRepository(repository)).dirty).toBe(true);
  });
});
