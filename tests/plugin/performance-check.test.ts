import { describe, expect, it } from "vitest";

import { runPerformanceCheck } from "../../scripts/performance-check.js";
import vitestConfig from "../../vitest.config.js";

describe("release performance check", () => {
  it("bounds default test workers while retaining file-level parallelism", () => {
    const test = "test" in vitestConfig ? vitestConfig.test : undefined;
    expect(test).toMatchObject({
      maxWorkers: 2,
      fileParallelism: true,
      include: [
        "apps/**/test/**/*.test.{ts,tsx}",
        "packages/**/test/**/*.test.ts",
        "tests/plugin/**/*.test.ts",
      ],
      exclude: ["tests/e2e/**", ".worktrees/**"],
    });
  });

  it("loads the requested data volume and reports board/search timings", async () => {
    const result = await runPerformanceCheck({
      projectCount: 2,
      tasksPerProject: 10,
      auditsPerTask: 2,
      boardLimitMs: 2_000,
      searchLimitMs: 1_000,
    });

    expect(result.counts).toEqual({ projects: 2, tasks: 20, audits: 40 });
    expect(result.boardTaskCount).toBe(10);
    expect(result.searchResultCount).toBeGreaterThan(0);
    expect(result.timings.boardMs).toBeGreaterThanOrEqual(0);
    expect(result.timings.searchMs).toBeGreaterThanOrEqual(0);
  });
});
