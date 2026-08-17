import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { SafeLogger } from "../src/logger.js";

describe("SafeLogger", () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
    root = undefined;
  });

  it("persists only allowlisted fields and truncates messages", async () => {
    root = await mkdtemp(join(tmpdir(), "taskboard-logs-"));
    const logger = new SafeLogger({ directory: root });
    await logger.write({
      level: "error",
      code: "TEST_FAILURE",
      adapter: "browser",
      correlationId: "correlation-1",
      message: "x".repeat(2_100),
      taskBody: "secret task text",
      controlCredential: "secret control",
      bootstrapToken: "secret bootstrap",
    });

    const contents = await readFile(join(root, "taskboard.log"), "utf8");
    const parsed = JSON.parse(contents.trim()) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["adapter", "code", "correlationId", "level", "message"]);
    expect((parsed.message as string)).toHaveLength(2_000);
    expect(contents).not.toContain("secret task text");
    expect(contents).not.toContain("secret control");
    expect(contents).not.toContain("secret bootstrap");
  });

  it("rotates at one MiB and retains five files", async () => {
    root = await mkdtemp(join(tmpdir(), "taskboard-logs-"));
    const logger = new SafeLogger({ directory: root, maxBytes: 120 });
    for (let index = 0; index < 12; index += 1) {
      await logger.write({ level: "info", code: "ROTATE", message: `${index}-${"x".repeat(80)}` });
    }
    expect((await readdir(root)).sort()).toEqual([
      "taskboard.log",
      "taskboard.log.1",
      "taskboard.log.2",
      "taskboard.log.3",
      "taskboard.log.4",
    ]);
  });
});
