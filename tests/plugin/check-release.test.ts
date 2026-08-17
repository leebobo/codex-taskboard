import { describe, expect, it } from "vitest";

import { buildNpmInvocation, getReleaseChecks } from "../../scripts/check-release.js";

describe("release command launcher", () => {
  it("runs the npm CLI through Node instead of spawning npm.cmd directly", () => {
    expect(buildNpmInvocation(["run", "check"], { npm_execpath: "C:/npm/npm-cli.js" }, "win32", "C:/node/node.exe"))
      .toEqual({ command: "C:/node/node.exe", args: ["C:/npm/npm-cli.js", "run", "check"] });
  });

  it("falls back to the platform npm executable outside an npm script", () => {
    expect(buildNpmInvocation(["test"], {}, "darwin", "/usr/bin/node"))
      .toEqual({ command: "npm", args: ["test"] });
  });

  it("runs bounded release stages sequentially in release order", () => {
    expect(getReleaseChecks()).toEqual([
      ["Static checks", ["run", "check"]],
      ["Unit and integration tests", ["test", "--", "--exclude", "tests/plugin/standalone-startup.test.ts", "--maxWorkers=2"]],
      ["Packaged standalone startup", ["test", "--", "--run", "tests/plugin/standalone-startup.test.ts", "--maxWorkers=1"]],
      ["Production build", ["run", "build"]],
      ["Desktop and mobile browser tests", ["run", "test:e2e", "--", "--workers", "2"]],
      ["100k-task performance gate", ["run", "check:performance"]],
      ["Windows package", ["run", "package:win"]],
      ["macOS package", ["run", "package:mac"]],
      ["Installed package smoke", ["run", "test:installed"]],
    ]);
  });
});
