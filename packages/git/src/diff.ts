import { runGit } from "./command.js";

export interface DiffSummary {
  nameStatus: string[];
  stat: string;
  patch: string;
}

export async function getDiff(worktreePath: string, baseRef: string): Promise<DiffSummary> {
  const [nameStatus, stat, patch] = await Promise.all([
    runGit(worktreePath, ["diff", "--name-status", `${baseRef}...HEAD`]),
    runGit(worktreePath, ["diff", "--stat", `${baseRef}...HEAD`]),
    runGit(worktreePath, ["diff", "--no-ext-diff", `${baseRef}...HEAD`])
  ]);
  return {
    nameStatus: nameStatus.stdout.split(/\r?\n/).filter(Boolean),
    stat: stat.stdout,
    patch: patch.stdout
  };
}

function quoteGitArg(value: string): string {
  if (/^[a-zA-Z0-9_./-]+$/.test(value)) return value;
  return `"${value.replaceAll('"', '\\"')}"`;
}

export function buildMergeCommand(input: { branch: string; targetBranch: string }): string {
  return `git switch ${quoteGitArg(input.targetBranch)} && git merge -- ${quoteGitArg(input.branch)}`;
}
