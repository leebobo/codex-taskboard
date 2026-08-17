import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { cleanupWorktree, createWorktree, preflightCleanup } from "../src/index.js";
import { makeGitRepository, runGitForTest } from "./helpers.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("worktree cleanup safety", () => {
  it("refuses dirty worktree cleanup even with a confirmation token", async () => {
    const root = await mkdtemp(join(tmpdir(), "taskboard-cleanup-"));
    roots.push(root);
    const repository = await makeGitRepository(root);
    const destination = join(root, "worktrees", "task-1");
    const worktree = await createWorktree({
      projectPath: repository,
      taskId: "task-1",
      destinationPath: destination,
      baseRef: "HEAD"
    });
    await writeFile(join(destination, "dirty.txt"), "dirty", "utf8");

    const impact = await preflightCleanup({ repositoryPath: repository, ...worktree });
    expect(impact.safe).toBe(false);
    expect(impact.reasons).toContain("UNCOMMITTED_CHANGES");
    await expect(cleanupWorktree({
      repositoryPath: repository,
      ...worktree,
      confirmationToken: "confirm"
    })).rejects.toThrow("GIT_PREFLIGHT_FAILED");
  });

  it("removes a clean merged worktree only with explicit confirmation", async () => {
    const root = await mkdtemp(join(tmpdir(), "taskboard-merged-"));
    roots.push(root);
    const repository = await makeGitRepository(root);
    const destination = join(root, "worktrees", "task-1");
    const worktree = await createWorktree({
      projectPath: repository,
      taskId: "task-1",
      destinationPath: destination,
      baseRef: "HEAD"
    });
    expect((await preflightCleanup({ repositoryPath: repository, ...worktree })).safe).toBe(true);
    await expect(cleanupWorktree({ repositoryPath: repository, ...worktree }))
      .rejects.toThrow("USER_CONFIRMATION_REQUIRED");
    await cleanupWorktree({ repositoryPath: repository, ...worktree, confirmationToken: "confirm" });
    expect((await runGitForTest(repository, ["worktree", "list", "--porcelain"]))).not.toContain(destination);
  });
});
