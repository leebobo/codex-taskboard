import { spawn } from "node:child_process";

import { describe, expect, it } from "vitest";

import { startPackagedCliFixture } from "./packaged-cli-fixture.js";

const COLD_POWERSHELL_CAPTURE_TIMEOUT_MS = 15_000;

describe("packaged standalone startup", () => {
  it("opens the packaged standalone service with MCP disabled", async () => {
    const fixture = await startPackagedCliFixture("win32");
    try {
      const result = await fixture.cli(["open", "--json"]);
      expect(result, result.stderr).toMatchObject({ exitCode: 0 });
      const body = JSON.parse(result.stdout);
      expect(body.data.url).toMatch(/^http:\/\/(localhost|127\.0\.0\.1):\d+\/bootstrap\?token=/);
      await expect(fetch(body.data.url)).resolves.toMatchObject({ status: 200 });
    } finally {
      await fixture.close();
    }
  }, 60_000);

  it.skipIf(process.platform !== "win32")("keeps a cold PowerShell child observable past the former eight-second budget", async () => {
    const command = startCapturedPowerShell(
      "--eval",
      process.cwd(),
      ["setTimeout(() => process.exit(0), 8500)"],
      COLD_POWERSHELL_CAPTURE_TIMEOUT_MS,
    );
    try {
      const result = await command.observation;

      expect(result.timedOut, JSON.stringify(result)).toBe(false);
      expect(result.exitCode, JSON.stringify(result)).toBe(0);
      expect(result.stderr).toBe("");
    } finally {
      await command.closed;
    }
  }, 30_000);

  it.skipIf(process.platform !== "win32")("closes a cold PowerShell capture while the runtime stays healthy", async () => {
    const fixture = await startPackagedCliFixture("win32");
    const command = startCapturedPowerShell(
      fixture.cliPath,
      fixture.dataRoot,
      ["open", "--json"],
      COLD_POWERSHELL_CAPTURE_TIMEOUT_MS,
    );
    try {
      const result = await command.observation;

      expect(result.timedOut, JSON.stringify(result)).toBe(false);
      expect(result.exitCode).toBe(0);
      const body = JSON.parse(result.stdout);
      expect(body.data.status).toBe("started");
      await expect(fetch(body.data.url)).resolves.toMatchObject({ status: 200 });
    } finally {
      await fixture.close();
      await command.closed;
    }
  }, 60_000);
});

function quotePowerShell(value: string): string {
  return "'" + value.replace(/'/g, "''") + "'";
}

function startCapturedPowerShell(
  wrapperPath: string,
  dataRoot: string,
  args: string[],
  timeoutMs: number,
): {
  observation: Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }>;
  closed: Promise<void>;
} {
  const command = [process.execPath, wrapperPath, ...args].map(quotePowerShell).join(" ");
  const child = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "& " + command], {
    env: { ...process.env, PLUGIN_DATA: dataRoot, TASKBOARD_MCP_DISABLED: "1" },
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });

  const closedResult = new Promise<{ exitCode: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (exitCode) => resolve({ exitCode, stdout, stderr }));
  });
  const closed = closedResult.then(() => undefined);
  let observationTimeout: ReturnType<typeof setTimeout>;
  const observation = Promise.race([
    closedResult.then((result) => ({ ...result, timedOut: false })),
    new Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }>((resolve) => {
      observationTimeout = setTimeout(
        () => resolve({ exitCode: child.exitCode, stdout, stderr, timedOut: true }),
        timeoutMs,
      );
    }),
  ]);
  void closedResult.then(
    () => clearTimeout(observationTimeout),
    () => clearTimeout(observationTimeout),
  );
  return { observation, closed };
}
