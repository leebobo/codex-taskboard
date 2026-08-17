import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

import { validatePluginTree } from "../../scripts/check-plugin-manifest.js";

describe("plugin contract", () => {
  it("accepts the complete local Taskboard plugin tree", () => {
    const result = validatePluginTree(".");

    expect(result.errors).toEqual([]);
    expect(result.platforms).toEqual(["win32", "darwin"]);
    expect(result.transport).toBe("stdio");
    expect(result.forbiddenFeatures).toEqual([]);
  });

  it("does not claim a custom route through .app.json", () => {
    const result = validatePluginTree(".");

    expect(result.hasAppCompatibilityManifest).toBe(false);
  });

  it("keeps MCP compatibility while defaulting prompts to the standalone CLI", () => {
    const manifest = JSON.parse(readFileSync(".codex-plugin/plugin.json", "utf8"));

    expect(manifest.mcpServers).toBe("./.mcp.json");
    expect(manifest.apps).toBeUndefined();
    expect(manifest.interface.defaultPrompt).toEqual([
      "Open the standalone Codex Taskboard",
      "Create a tracked task with the Taskboard CLI",
      "Update the task linked to this session",
    ]);
  });

  it("requires service-level permission before a sibling worktree start", () => {
    const skill = readFileSync("skills/manage-taskboard/SKILL.md", "utf8");
    const normalized = skill.toLowerCase();

    expect(normalized).toContain("cold `open`");
    expect(normalized).toContain("stop the current taskboard runtime");
    expect(skill).toContain("node \"<absolute-wrapper>\" stop --json");
    expect(normalized).toContain("verify the replacement runtime");
    expect(skill).not.toContain("permission for the exact `task start` command");
  });

  it("requires server, CLI, and UI artifacts for production validation", async () => {
    const root = await mkdtemp(join(tmpdir(), "codex-taskboard-production-manifest-"));
    try {
      await Promise.all([
        mkdir(resolve(root, ".codex-plugin"), { recursive: true }),
        mkdir(resolve(root, "hooks"), { recursive: true }),
        mkdir(resolve(root, "skills", "manage-taskboard"), { recursive: true }),
      ]);
      await Promise.all([
        writeFile(resolve(root, ".codex-plugin", "plugin.json"), JSON.stringify({
          name: "codex-taskboard",
          skills: "./skills/",
          mcpServers: "./.mcp.json",
        })),
        writeFile(resolve(root, "package.json"), JSON.stringify({ name: "codex-taskboard", os: ["win32", "darwin"] })),
        writeFile(resolve(root, ".mcp.json"), JSON.stringify({
          mcpServers: { codex_taskboard: { command: "node", args: ["./dist/mcp/server.js"] } },
        })),
        writeFile(resolve(root, "hooks", "hooks.json"), "{}"),
        writeFile(resolve(root, "hooks", "session-context.mjs"), ""),
        writeFile(resolve(root, "skills", "manage-taskboard", "SKILL.md"), "# Taskboard\n"),
      ]);

      expect(validatePluginTree(root, { requireProductionArtifacts: true }).errors).toEqual([
        "standalone server artifact is missing",
        "standalone CLI artifact is missing",
        "standalone UI artifact is missing",
      ]);

      await Promise.all([
        mkdir(resolve(root, "dist", "taskboard"), { recursive: true }),
        mkdir(resolve(root, "dist", "ui"), { recursive: true }),
      ]);
      await Promise.all([
        writeFile(resolve(root, "dist", "taskboard", "server.js"), ""),
        writeFile(resolve(root, "dist", "taskboard", "cli.js"), ""),
        writeFile(resolve(root, "dist", "ui", "index.html"), ""),
      ]);
      expect(validatePluginTree(root, { requireProductionArtifacts: true }).errors).toEqual([]);
    } finally {
      const relativeRoot = relative(resolve(tmpdir()), resolve(root));
      if (relativeRoot === ".." || relativeRoot.startsWith(`..${sep}`)) {
        throw new Error(`Refusing to remove manifest fixture outside the temp directory: ${root}`);
      }
      await rm(root, { recursive: true, force: true });
    }
  });
});
