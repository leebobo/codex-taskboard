import { normalize } from "node:path";

import { isBranchMerged } from "./branches.js";
import { runGit } from "./command.js";

export interface CleanupInput {
  repositoryPath: string;
  path: string;
  branch: string;
  targetBranch?: string;
}

export interface CleanupImpact {
  safe: boolean;
  reasons: Array<"UNCOMMITTED_CHANGES" | "UNMERGED_COMMITS" | "WORKTREE_MISSING">;
  path: string;
  branch: string;
  targetBranch: string;
}

export async function preflightCleanup(input: CleanupInput): Promise<CleanupImpact> {
  const targetBranch = input.targetBranch ?? "HEAD";
  const list = await runGit(input.repositoryPath, ["worktree", "list", "--porcelain"]);
  const reasons: CleanupImpact["reasons"] = [];
  const listedPaths = list.stdout
    .split(/\r?\n/)
    .filter((line) => line.startsWith("worktree "))
    .map((line) => normalize(line.slice("worktree ".length)));
  if (!listedPaths.includes(normalize(input.path))) reasons.push("WORKTREE_MISSING");
  if (reasons.length === 0) {
    const status = await runGit(input.path, ["status", "--porcelain=v1"]);
    if (status.stdout.trim()) reasons.push("UNCOMMITTED_CHANGES");
    if (!(await isBranchMerged(input.repositoryPath, input.branch, targetBranch))) {
      reasons.push("UNMERGED_COMMITS");
    }
  }
  return { safe: reasons.length === 0, reasons, path: input.path, branch: input.branch, targetBranch };
}

export async function cleanupWorktree(
  input: CleanupInput & { confirmationToken?: string }
): Promise<void> {
  if (!input.confirmationToken?.trim()) throw new Error("USER_CONFIRMATION_REQUIRED");
  const impact = await preflightCleanup(input);
  if (!impact.safe) throw new Error(`GIT_PREFLIGHT_FAILED: ${impact.reasons.join(",")}`);
  await runGit(input.repositoryPath, ["worktree", "remove", input.path]);
}
