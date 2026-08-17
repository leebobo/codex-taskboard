import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    maxWorkers: 2,
    fileParallelism: true,
    include: [
      "apps/**/test/**/*.test.{ts,tsx}",
      "packages/**/test/**/*.test.ts",
      "tests/plugin/**/*.test.ts",
    ],
    exclude: ["tests/e2e/**", ".worktrees/**"],
  },
});
