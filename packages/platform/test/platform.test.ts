import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { buildFileDialogCommand, buildOpenUrlCommand, ensureDataDirectories, getDataPaths, runDirect, showFileDialog } from "../src/index.js";

describe("cross-platform paths", () => {
  it("uses PLUGIN_DATA when the host supplies it", () => {
    expect(getDataPaths("win32", { PLUGIN_DATA: "D:\\plugin-data" }).root)
      .toBe("D:\\plugin-data");
    expect(getDataPaths("darwin", { PLUGIN_DATA: "/tmp/plugin-data" }).root)
      .toBe("/tmp/plugin-data");
  });

  it("uses platform-native fallback paths", () => {
    expect(getDataPaths("win32", { LOCALAPPDATA: "C:\\Users\\demo\\AppData\\Local" }).root)
      .toBe("C:\\Users\\demo\\AppData\\Local\\Codex Taskboard");
    expect(getDataPaths("darwin", { HOME: "/Users/demo" }).root)
      .toBe("/Users/demo/Library/Application Support/Codex Taskboard");
  });

  it("keeps runtime state under the resolved data root", () => {
    expect(getDataPaths("win32", { PLUGIN_DATA: "D:\\plugin-data" })).toMatchObject({
      runtime: "D:\\plugin-data\\runtime.json",
      runtimeLock: "D:\\plugin-data\\runtime.lock"
    });
    expect(getDataPaths("darwin", { PLUGIN_DATA: "/tmp/plugin-data" })).toMatchObject({
      runtime: "/tmp/plugin-data/runtime.json",
      runtimeLock: "/tmp/plugin-data/runtime.lock"
    });
  });

  it("rejects unsupported platforms", () => {
    expect(() => getDataPaths("linux", { HOME: "/home/demo" })).toThrow("PLATFORM_UNSUPPORTED");
  });

  it("builds direct native chooser commands without a shell", () => {
    expect(buildFileDialogCommand("win32", "directory")).toMatchObject({ shell: false });
    expect(buildFileDialogCommand("darwin", "open_zip")).toMatchObject({
      command: "osascript",
      shell: false
    });
  });

  it("creates every writable data directory before service startup", async () => {
    const root = await mkdtemp(join(tmpdir(), "taskboard-paths-"));
    try {
      const paths = getDataPaths("win32", { PLUGIN_DATA: root });
      await ensureDataDirectories(paths);
      for (const path of [
        paths.root,
        paths.attachments,
        paths.backups,
        paths.logs,
        paths.diagnostics,
        paths.staging,
        paths.sessionContext
      ]) {
        expect((await stat(path)).isDirectory()).toBe(true);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("returns a trimmed native dialog path or null on cancellation", async () => {
    await expect(showFileDialog("win32", "open_zip", async () => ({ exitCode: 0, stdout: "  D:/backup.zip \r\n", stderr: "" }))).resolves.toBe("D:/backup.zip");
    await expect(showFileDialog("darwin", "save_zip", async () => ({ exitCode: 0, stdout: "\n", stderr: "" }))).resolves.toBeNull();
    await expect(showFileDialog("darwin", "open_file", async () => ({ exitCode: 1, stdout: "", stderr: "execution error: User canceled. (-128)" }))).resolves.toBeNull();
  });

  it("reports native dialog failures that are not user cancellation", async () => {
    await expect(showFileDialog("darwin", "open_file", async () => ({ exitCode: 1, stdout: "", stderr: "permission denied" })))
      .rejects.toThrow("FILE_DIALOG_FAILED");
  });

  it("builds direct native browser commands without shell interpolation", () => {
    expect(buildOpenUrlCommand("win32", "http://127.0.0.1:1234/bootstrap?token=a&next=b")).toEqual({
      command: "rundll32.exe",
      args: ["url.dll,FileProtocolHandler", "http://127.0.0.1:1234/bootstrap?token=a&next=b"],
      shell: false,
    });
    expect(buildOpenUrlCommand("darwin", "http://127.0.0.1:1234/bootstrap?token=a&next=b")).toEqual({
      command: "open",
      args: ["http://127.0.0.1:1234/bootstrap?token=a&next=b"],
      shell: false,
    });
  });

  it("aborts a hung direct child process", async () => {
    const controller = new AbortController();
    const abort = setTimeout(() => controller.abort(), 20);
    try {
      await expect(runDirect({
        command: process.execPath,
        args: ["-e", "setInterval(() => undefined, 1000)"],
        shell: false
      }, undefined, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    } finally {
      clearTimeout(abort);
    }
  });
});
