import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const checks: Array<[string, string[]]> = [
  ["Static checks", ["run", "check"]],
  ["Unit and integration tests", ["test", "--", "--exclude", "tests/plugin/standalone-startup.test.ts", "--maxWorkers=2"]],
  ["Packaged standalone startup", ["test", "--", "--run", "tests/plugin/standalone-startup.test.ts", "--maxWorkers=1"]],
  ["Production build", ["run", "build"]],
  ["Desktop and mobile browser tests", ["run", "test:e2e", "--", "--workers", "2"]],
  ["100k-task performance gate", ["run", "check:performance"]],
  ["Windows package", ["run", "package:win"]],
  ["macOS package", ["run", "package:mac"]],
  ["Installed package smoke", ["run", "test:installed"]],
];

export function getReleaseChecks(): Array<[string, string[]]> {
  return checks.map(([label, args]) => [label, [...args]]);
}

export function buildNpmInvocation(
  args: string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
  execPath = process.execPath,
): { command: string; args: string[] } {
  if (env.npm_execpath) return { command: execPath, args: [env.npm_execpath, ...args] };
  if (platform === "win32") return { command: env.ComSpec ?? "cmd.exe", args: ["/d", "/s", "/c", "npm", ...args] };
  return { command: "npm", args };
}

export function checkRelease(): void {
  for (const [label, args] of checks) {
    process.stdout.write(`\n[release] ${label}\n`);
    const invocation = buildNpmInvocation(args);
    const result = spawnSync(invocation.command, invocation.args, { cwd: process.cwd(), stdio: "inherit", shell: false });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${label} failed with exit code ${result.status ?? "unknown"}.`);
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) checkRelease();
