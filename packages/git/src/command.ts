import { spawn } from "node:child_process";

export interface GitResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export class GitCommandError extends Error {
  constructor(
    public readonly args: string[],
    public readonly result: GitResult
  ) {
    super(result.stderr.trim() || `git ${args.join(" ")} failed with exit code ${result.exitCode}`);
    this.name = "GitCommandError";
  }
}

export function runGit(cwd: string, args: string[], allowFailure = false): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => {
      const result = { stdout, stderr, exitCode: code ?? -1 };
      if (!allowFailure && result.exitCode !== 0) reject(new GitCommandError(args, result));
      else resolve(result);
    });
  });
}
