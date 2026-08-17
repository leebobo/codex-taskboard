import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { spawn } from "node:child_process";

export function runGitForTest(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, { cwd, shell: false, windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => code === 0 ? resolve(stdout) : reject(new Error(stderr)));
  });
}

export async function makeGitRepository(root: string): Promise<string> {
  const repository = join(root, "repository");
  await mkdir(repository, { recursive: true });
  await runGitForTest(repository, ["init", "-b", "main"]);
  await runGitForTest(repository, ["config", "user.name", "Taskboard Tests"]);
  await runGitForTest(repository, ["config", "user.email", "taskboard@example.invalid"]);
  await writeFile(join(repository, "README.md"), "fixture\n", "utf8");
  await runGitForTest(repository, ["add", "README.md"]);
  await runGitForTest(repository, ["commit", "-m", "fixture"]);
  return repository;
}
