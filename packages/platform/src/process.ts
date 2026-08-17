import { spawn } from "node:child_process";

export interface DirectCommand {
  command: string;
  args: string[];
  shell: false;
}

export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export function buildOpenUrlCommand(platform: NodeJS.Platform, url: string): DirectCommand {
  if (platform === "win32") {
    return {
      command: "rundll32.exe",
      args: ["url.dll,FileProtocolHandler", url],
      shell: false,
    };
  }
  if (platform === "darwin") {
    return { command: "open", args: [url], shell: false };
  }
  throw new Error("PLATFORM_UNSUPPORTED");
}

export function runDirect(command: DirectCommand, cwd?: string, signal?: AbortSignal): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command.command, command.args, {
      cwd,
      shell: false,
      signal,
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
    child.once("close", (code) => resolve({ exitCode: code ?? -1, stdout, stderr }));
  });
}
