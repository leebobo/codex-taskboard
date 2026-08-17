import { runGit } from "./command.js";

export async function detectProjectType(projectPath: string): Promise<"git" | "directory"> {
  const result = await runGit(projectPath, ["rev-parse", "--is-inside-work-tree"], true);
  return result.exitCode === 0 && result.stdout.trim() === "true" ? "git" : "directory";
}
