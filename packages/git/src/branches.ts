import { runGit } from "./command.js";

export function taskBranchName(taskId: string): string {
  const slug = taskId
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 64);
  if (!slug) throw new Error("TASK_ID_CANNOT_FORM_BRANCH");
  return `task/${slug}`;
}

export async function branchExists(repositoryPath: string, branch: string): Promise<boolean> {
  const result = await runGit(repositoryPath, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], true);
  return result.exitCode === 0;
}

export async function isBranchMerged(
  repositoryPath: string,
  branch: string,
  targetBranch = "HEAD"
): Promise<boolean> {
  const result = await runGit(repositoryPath, ["merge-base", "--is-ancestor", branch, targetBranch], true);
  return result.exitCode === 0;
}
