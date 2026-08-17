import { spawn } from "node:child_process";
import { access, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import { openDatabase } from "../../packages/db/src/index.js";
import { ensureDataDirectories, getDataPaths } from "../../packages/platform/src/index.js";
import { buildMcp } from "../../scripts/build-mcp.js";
import { diagnoseTaskboard } from "../../scripts/diagnose.js";
import { packagePlugin } from "../../scripts/package-plugin.js";

function runNodeScript(script: string, env: NodeJS.ProcessEnv, timeoutMs = 5_000): Promise<{
  exitCode: number | null;
  stderr: string;
  stdout: string;
  timedOut: boolean;
}> {
  return new Promise((resolveResult, reject) => {
    const child = spawn(process.execPath, [script], {
      env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stderr = "";
    let stdout = "";
    let timedOut = false;
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (exitCode) => {
      clearTimeout(timer);
      resolveResult({ exitCode, stderr, stdout, timedOut });
    });
  });
}

describe("plugin release artifacts", () => {
  it.each(["win32", "darwin"] as const)("packages a self-contained %s archive without source or node_modules", async (platform) => {
    const archivePath = await packagePlugin(platform);
    const zip = await JSZip.loadAsync(await readFile(archivePath));
    const entries = Object.keys(zip.files);
    expect(entries).toContain("codex-taskboard/.codex-plugin/plugin.json");
    expect(entries).toContain("codex-taskboard/.mcp.json");
    expect(entries).toContain("codex-taskboard/dist/mcp/server.js");
    expect(entries).toContain("codex-taskboard/dist/taskboard/server.js");
    expect(entries).toContain("codex-taskboard/dist/taskboard/cli.js");
    expect(entries).toContain("codex-taskboard/dist/ui/index.html");
    expect(entries).toContain("codex-taskboard/skills/manage-taskboard/SKILL.md");
    expect(entries).toContain("codex-taskboard/platform.json");
    expect(entries).toContain("codex-taskboard/LICENSE");
    expect(entries).toContain("codex-taskboard/README.md");
    expect(entries).toContain("codex-taskboard/README.en.md");
    expect(entries.some((entry) =>
      entry.includes("node_modules/")
      || entry.includes("packages/")
      || entry.includes("apps/")
      || entry.endsWith("/.app.json")
    )).toBe(false);
    expect(resolve(archivePath)).toContain(resolve("artifacts"));
    expect(archivePath).toContain(platform);
  }, 30_000);

  it("builds concurrent packages in isolated output roots", async () => {
    const temporaryRoot = await mkdtemp(join(tmpdir(), "codex-taskboard-concurrent-package-"));
    try {
      const windowsBuildRoot = resolve(temporaryRoot, "win-build");
      const macBuildRoot = resolve(temporaryRoot, "mac-build");
      const windowsArchive = resolve(temporaryRoot, "win.zip");
      const macArchive = resolve(temporaryRoot, "mac.zip");
      const [actualWindowsArchive, actualMacArchive] = await Promise.all([
        packagePlugin("win32", { buildOutputRoot: windowsBuildRoot, archiveOutputPath: windowsArchive }),
        packagePlugin("darwin", { buildOutputRoot: macBuildRoot, archiveOutputPath: macArchive }),
      ]);

      expect(actualWindowsArchive).toBe(windowsArchive);
      expect(actualMacArchive).toBe(macArchive);
      for (const [archive, buildRoot] of [
        [windowsArchive, windowsBuildRoot],
        [macArchive, macBuildRoot],
      ] as const) {
        const zip = await JSZip.loadAsync(await readFile(archive));
        expect(Object.keys(zip.files)).toEqual(expect.arrayContaining([
          "codex-taskboard/dist/taskboard/server.js",
          "codex-taskboard/dist/taskboard/cli.js",
          "codex-taskboard/dist/ui/index.html",
          "codex-taskboard/dist/mcp/server.js",
        ]));
        await expect(access(resolve(buildRoot, "dist", "taskboard", "server.js"))).resolves.toBeUndefined();
      }
    } finally {
      const relativeRoot = relative(resolve(tmpdir()), resolve(temporaryRoot));
      if (relativeRoot === ".." || relativeRoot.startsWith(`..${sep}`)) {
        throw new Error(`Refusing to remove package fixture outside the temp directory: ${temporaryRoot}`);
      }
      await rm(temporaryRoot, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("standalone diagnostics", () => {
  it("runs the bundled diagnostic without starting the standalone service", async () => {
    const temporaryRoot = await mkdtemp(join(tmpdir(), "codex-taskboard-bundled-diagnose-"));
    try {
      const dataRoot = resolve(temporaryRoot, "data");
      const outputDirectory = resolve(temporaryRoot, "plugin", "dist", "mcp");
      const paths = getDataPaths(process.platform, { ...process.env, PLUGIN_DATA: dataRoot });
      await buildMcp(outputDirectory);

      const result = await runNodeScript(resolve(outputDirectory, "diagnose.js"), {
        ...process.env,
        PLUGIN_DATA: dataRoot,
      }, 2_000);

      expect(result).toMatchObject({ exitCode: 0, stderr: "", timedOut: false });
      expect(JSON.parse(result.stdout)).toMatchObject({
        databaseHealthy: false,
        databaseIntegrity: "missing",
        runtimeDescriptorPresent: false,
        runtimeVerified: false,
        runtimeStatus: "not-running",
        loopbackAddress: null,
      });
      await expect(access(dataRoot)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(access(paths.database)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(readFile(paths.runtime, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      const relativeRoot = relative(resolve(tmpdir()), resolve(temporaryRoot));
      if (relativeRoot === ".." || relativeRoot.startsWith(`..${sep}`)) {
        throw new Error(`Refusing to remove diagnostic fixture outside the temp directory: ${temporaryRoot}`);
      }
      await rm(temporaryRoot, { recursive: true, force: true });
    }
  });

  it("inspects an existing legacy database without changing its files or schema", async () => {
    const temporaryRoot = await mkdtemp(join(tmpdir(), "codex-taskboard-legacy-diagnose-"));
    try {
      const dataRoot = resolve(temporaryRoot, "data");
      const paths = getDataPaths(process.platform, { ...process.env, PLUGIN_DATA: dataRoot });
      await mkdir(dataRoot, { recursive: true });
      const legacy = new DatabaseSync(paths.database);
      legacy.exec("CREATE TABLE legacy_marker(id INTEGER PRIMARY KEY, value TEXT NOT NULL)");
      legacy.prepare("INSERT INTO legacy_marker(value) VALUES (?)").run("unchanged");
      legacy.close();
      const beforeDatabase = await readFile(paths.database);
      const beforeEntries = await readdir(dataRoot);

      const report = await diagnoseTaskboard({
        platform: process.platform,
        paths,
        pluginRoot: temporaryRoot,
        readRuntime: async () => null,
        runGit: async () => ({ exitCode: 1, stdout: "", stderr: "not installed" }),
      });

      expect(report).toMatchObject({ databaseHealthy: true, databaseIntegrity: "ok" });
      expect(await readFile(paths.database)).toEqual(beforeDatabase);
      expect(await readdir(dataRoot)).toEqual(beforeEntries);
      const inspected = new DatabaseSync(paths.database, { readOnly: true });
      try {
        expect(inspected.prepare("SELECT value FROM legacy_marker").get()).toEqual({ value: "unchanged" });
        expect(inspected.prepare("SELECT name FROM sqlite_master WHERE name = 'schema_migrations'").get()).toBeUndefined();
      } finally {
        inspected.close();
      }
    } finally {
      const relativeRoot = relative(resolve(tmpdir()), resolve(temporaryRoot));
      if (relativeRoot === ".." || relativeRoot.startsWith(`..${sep}`)) {
        throw new Error(`Refusing to remove diagnostic fixture outside the temp directory: ${temporaryRoot}`);
      }
      await rm(temporaryRoot, { recursive: true, force: true });
    }
  });

  it("returns only allowlisted health metadata without runtime credentials or project content", async () => {
    const temporaryRoot = await mkdtemp(join(tmpdir(), "codex-taskboard-diagnose-"));
    try {
      const dataRoot = resolve(temporaryRoot, "data");
      const pluginRoot = resolve(temporaryRoot, "plugin");
      const paths = getDataPaths(process.platform, { ...process.env, PLUGIN_DATA: dataRoot });
      await ensureDataDirectories(paths);
      const database = openDatabase({ databasePath: paths.database });
      database.db.prepare(`
        INSERT INTO projects(id, name, path, type, created_at, updated_at)
        VALUES (?, ?, ?, 'directory', ?, ?)
      `).run("project-private", "PRIVATE_PROJECT_CONTENT", resolve(temporaryRoot, "PRIVATE_CODEX_STATE"), new Date().toISOString(), new Date().toISOString());
      database.close();
      await mkdir(resolve(pluginRoot, "dist", "ui"), { recursive: true });
      await writeFile(resolve(pluginRoot, "dist", "ui", "index.html"), "<!doctype html>");

      const report = await diagnoseTaskboard({
        platform: process.platform,
        paths,
        pluginRoot,
        readRuntime: async () => ({
          pid: process.pid,
          port: 43123,
          instanceId: "instance-private",
          controlCredential: "PRIVATE_CONTROL_CREDENTIAL",
          startedAt: new Date().toISOString(),
        }),
        verifyRuntime: async () => true,
        runGit: async () => ({ exitCode: 0, stdout: "git version 2.51.0\n", stderr: "" }),
      });

      expect(report).toEqual({
        pluginVersion: "0.1.0",
        platform: process.platform,
        storageWritable: true,
        databaseHealthy: true,
        databaseIntegrity: "ok",
        gitAvailable: true,
        gitVersion: "git version 2.51.0",
        runtimeDescriptorPresent: true,
        runtimeVerified: true,
        runtimeStatus: "healthy",
        loopbackAddress: "http://127.0.0.1:43123",
        standaloneUiPresent: true,
      });
      expect(JSON.stringify(report)).not.toMatch(/PRIVATE_CONTROL_CREDENTIAL|PRIVATE_PROJECT_CONTENT|PRIVATE_CODEX_STATE|bootstrap/i);
    } finally {
      const relativeRoot = relative(resolve(tmpdir()), resolve(temporaryRoot));
      if (relativeRoot === ".." || relativeRoot.startsWith(`..${sep}`)) {
        throw new Error(`Refusing to remove diagnostic fixture outside the temp directory: ${temporaryRoot}`);
      }
      await rm(temporaryRoot, { recursive: true, force: true });
    }
  });
});
