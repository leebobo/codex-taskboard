import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const roots: string[] = [];
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))));

describe("SessionStart hook", () => {
  it("records only the public session id and cwd without creating a task", async () => {
    const dataRoot = await mkdtemp(join(tmpdir(), "taskboard-hook-"));
    roots.push(dataRoot);
    const output = await runHook(dataRoot, {
      session_id: "session-1",
      cwd: "D:/demo",
      source: "startup",
      transcript_path: "D:/private/transcript.jsonl"
    });
    const stored = JSON.parse(await readFile(join(dataRoot, "session-context", "session-1.json"), "utf8"));

    expect(output.hookSpecificOutput.additionalContext).toContain("session_id=session-1");
    expect(stored).toEqual({ sessionId: "session-1", cwd: "D:/demo" });
    expect(JSON.stringify(stored)).not.toContain("transcript");
  });

  it("directs SessionStart context to the CLI and not MCP", async () => {
    const dataRoot = await mkdtemp(join(tmpdir(), "taskboard-hook-"));
    roots.push(dataRoot);

    const output = await runHook(dataRoot, { session_id: "s1", cwd: "D:/repo" });

    expect(output.hookSpecificOutput.additionalContext).toContain("Taskboard CLI");
    expect(output.hookSpecificOutput.additionalContext).not.toContain("MCP tools");
  });

  it("resolves the packaged CLI, forwards arguments, and propagates its result", async () => {
    const fixtureRoot = await mkdtemp(join(tmpdir(), "taskboard-wrapper-"));
    roots.push(fixtureRoot);
    const wrapperDirectory = join(fixtureRoot, "skills", "manage-taskboard", "scripts");
    const cliDirectory = join(fixtureRoot, "dist", "taskboard");
    await Promise.all([mkdir(wrapperDirectory, { recursive: true }), mkdir(cliDirectory, { recursive: true })]);
    await cp("skills/manage-taskboard/scripts/taskboard.mjs", join(wrapperDirectory, "taskboard.mjs"));
    await writeFile(
      join(cliDirectory, "cli.js"),
      [
        "module.exports = {",
        "  createDefaultCliDependencies() { return {}; },",
        "  async runCli(argv) {",
        "    return { exitCode: 23, stdout: JSON.stringify(argv), stderr: '' };",
        "  },",
        "};",
        "",
      ].join("\n"),
      "utf8",
    );

    const result = await runProcess("node", [join(wrapperDirectory, "taskboard.mjs"), "task", "get", "--task-id", "t1"]);

    expect(result).toEqual({ code: 23, stdout: '["task","get","--task-id","t1"]', stderr: "" });
  });
});

function runProcess(command: string, args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, stdout, stderr }));
  });
}

function runHook(dataRoot: string, payload: unknown): Promise<any> {
  return new Promise((resolve, reject) => {
    const child = spawn("node", ["hooks/session-context.mjs"], {
      cwd: process.cwd(),
      env: { ...process.env, PLUGIN_DATA: dataRoot },
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => code === 0 ? resolve(JSON.parse(stdout)) : reject(new Error(stderr)));
    child.stdin.end(JSON.stringify(payload));
  });
}
