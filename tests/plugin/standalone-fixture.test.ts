import type { ChildProcess } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  consumeCompleteLines,
  cleanupFixtureAfterFailure,
  firstCompleteLine,
  parseServerDescriptorLine,
  startServerHarness,
} from "../e2e/standalone-fixture.js";

function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Boolean(error && typeof error === "object" && "code" in error && (error as NodeJS.ErrnoException).code === "EPERM");
  }
}

describe("standalone E2E process framing", () => {
  it("waits for a complete newline-delimited server descriptor", () => {
    expect(firstCompleteLine('{"port":43')).toBeNull();
    expect(firstCompleteLine('{"port":43123}\ntrailing')).toBe('{"port":43123}');
    expect(firstCompleteLine('\r\n{"port":43123}\r\n')).toBe('{"port":43123}');
  });

  it("consumes complete log lines while retaining a trailing partial record", () => {
    expect(consumeCompleteLines('starting\r\nready soon\n{"port":43123}\r\n{"port":44')).toEqual({
      lines: ["starting", "ready soon", '{"port":43123}'],
      remainder: '{"port":44',
    });
  });

  it("diagnoses complete invalid JSON and descriptor schema", () => {
    expect(() => parseServerDescriptorLine("not-json")).toThrow(/invalid JSON/i);
    expect(() => parseServerDescriptorLine('{"port":"43123"}')).toThrow(/include a valid port/i);
    expect(parseServerDescriptorLine('{"port":43123}')).toBe(43123);
  });

  it("kills and awaits the exact server child after invalid startup output times out", async () => {
    const root = await mkdtemp(resolve(tmpdir(), "taskboard-fixture-failure-"));
    const harness = resolve(root, "bad-harness.mjs");
    const pidFile = resolve(root, "pid.txt");
    await writeFile(harness, `
import { writeFileSync } from "node:fs";
writeFileSync(process.env.TASKBOARD_TEST_PID_FILE, String(process.pid));
process.stdout.write("not-json\\n");
setInterval(() => undefined, 1000);
`, "utf8");

    try {
      const failure = await startServerHarness("failure-injection", harness, {
        ...process.env,
        TASKBOARD_TEST_PID_FILE: pidFile,
      }, 500, 2_000).catch((error: unknown) => error);
      const pid = Number(await readFile(pidFile, "utf8"));
      expect(String(failure)).toMatch(/did not start|invalid JSON/i);
      expect(processExists(pid)).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("retains the evidence root and preserves error order when exact cleanup cannot finish", async () => {
    const operationError = new Error("fixture setup failed");
    const cleanupError = new Error("exact child did not exit");
    const removeRoot = vi.fn(async () => undefined);

    const failure = await cleanupFixtureAfterFailure(
      "evidence-root",
      {} as ChildProcess,
      operationError,
      "failure injection",
      {
        terminate: async () => { throw cleanupError; },
        removeRoot,
      },
    ).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([operationError, cleanupError]);
    expect(removeRoot).not.toHaveBeenCalled();
  });
});
