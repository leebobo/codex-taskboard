import { dirname, normalize, resolve } from "node:path";
import { mkdir, stat } from "node:fs/promises";

import { branchExists, taskBranchName } from "./branches.js";
import { runGit } from "./command.js";
import { detectProjectType } from "./detect.js";

export interface WorktreeInfo {
  path: string;
  branch: string;
  head: string;
  bare: boolean;
}

export interface RepositorySnapshot {
  root: string;
  branch: string | null;
  dirty: boolean;
  worktrees: WorktreeInfo[];
}

function parseWorktreeList(output: string): WorktreeInfo[] {
  return output.trim().split(/\r?\n\r?\n/).filter(Boolean).map((block) => {
    const fields = new Map(block.split(/\r?\n/).map((line) => {
      const [key, ...value] = line.split(" ");
      return [key, value.join(" ")] as const;
    }));
    return {
      path: normalize(fields.get("worktree") ?? ""),
      branch: (fields.get("branch") ?? "").replace(/^refs\/heads\//, ""),
      head: fields.get("HEAD") ?? "",
      bare: fields.has("bare")
    };
  });
}

export async function scanRepository(projectPath: string): Promise<RepositorySnapshot> {
  if (await detectProjectType(projectPath) !== "git") throw new Error("GIT_PROJECT_REQUIRED");
  const [root, branch, status, worktrees] = await Promise.all([
    runGit(projectPath, ["rev-parse", "--show-toplevel"]),
    runGit(projectPath, ["branch", "--show-current"]),
    runGit(projectPath, ["status", "--porcelain=v1"]),
    runGit(projectPath, ["worktree", "list", "--porcelain"])
  ]);
  return {
    root: normalize(root.stdout.trim()),
    branch: branch.stdout.trim() || null,
    dirty: status.stdout.trim().length > 0,
    worktrees: parseWorktreeList(worktrees.stdout)
  };
}

export interface CreateWorktreeInput {
  projectPath: string;
  taskId: string;
  destinationPath: string;
  baseRef: string;
}

export async function createWorktree(input: CreateWorktreeInput): Promise<WorktreeInfo> {
  if (await detectProjectType(input.projectPath) !== "git") throw new Error("GIT_PROJECT_REQUIRED");
  const destination = resolve(input.destinationPath);
  try {
    await stat(destination);
    throw new Error("WORKTREE_DESTINATION_OCCUPIED");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const base = await runGit(input.projectPath, ["rev-parse", "--verify", input.baseRef], true);
  if (base.exitCode !== 0) throw new Error("GIT_BASE_REF_INVALID");
  const branch = taskBranchName(input.taskId);
  if (await branchExists(input.projectPath, branch)) throw new Error("GIT_BRANCH_COLLISION");
  await mkdir(dirname(destination), { recursive: true });
  await runGit(input.projectPath, ["worktree", "add", "-b", branch, destination, input.baseRef]);
  const snapshot = await scanRepository(input.projectPath);
  const created = snapshot.worktrees.find((worktree) => worktree.path === normalize(destination));
  if (!created) throw new Error("GIT_WORKTREE_NOT_DISCOVERABLE");
  return created;
}
