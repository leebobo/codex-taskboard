import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  OPTIONAL_MCP_TOOL_NAMES,
  assertNoLinkedExtractionAncestors,
  assertOptionalMcpTools,
  closeMcpChild,
  forceStopExactRuntime,
  getInstalledSmokeTargets,
  resolveArchiveEntry,
  withOwnedRuntimeCleanup,
  withTemporarilyUnavailableFile,
} from "../../scripts/installed-smoke.js";

describe("installed package smoke", () => {
  it("keeps every extracted archive entry inside the owned platform root", () => {
    const extractionRoot = resolve("test-results", "installed-smoke", "win32", "extracted");

    expect(resolveArchiveEntry(extractionRoot, "codex-taskboard/dist/taskboard/cli.js"))
      .toBe(resolve(extractionRoot, "codex-taskboard", "dist", "taskboard", "cli.js"));
    for (const entry of ["../outside", "codex-taskboard/../../outside", "/absolute", "C:/absolute", "..\\outside"]) {
      expect(() => resolveArchiveEntry(extractionRoot, entry)).toThrow(/archive entry/i);
    }
  });

  it("uses independent extraction and data roots for both package platforms", () => {
    const workspaceRoot = resolve("workspace");
    const targets = getInstalledSmokeTargets(workspaceRoot, "win32");

    expect(targets.map((target) => target.archivePlatform)).toEqual(["win32", "darwin"]);
    expect(new Set(targets.map((target) => target.extractionRoot)).size).toBe(2);
    expect(new Set(targets.map((target) => target.dataRoot)).size).toBe(2);
    expect(targets[0]).toMatchObject({ hostPlatform: "win32", hostLifecycleVerified: true });
    expect(targets[1]).toMatchObject({ hostPlatform: "win32", hostLifecycleVerified: false });
  });

  it("requires the complete optional automation tool surface", () => {
    expect(OPTIONAL_MCP_TOOL_NAMES).toEqual([
      "taskboard_bind_project",
      "taskboard_create_task",
      "taskboard_get_task_context",
      "taskboard_start_task",
      "taskboard_update_progress",
      "taskboard_update_session",
      "taskboard_add_comment",
      "taskboard_submit_review",
      "taskboard_request_attention",
      "open_taskboard",
    ]);
    expect(() => assertOptionalMcpTools(OPTIONAL_MCP_TOOL_NAMES.slice(1))).toThrow(/taskboard_bind_project/);
    expect(() => assertOptionalMcpTools([...OPTIONAL_MCP_TOOL_NAMES, "taskboard_ui_snapshot"]))
      .not.toThrow();
  });

  it("rejects linked ancestors before replacing a fixed smoke root", async () => {
    const workspaceRoot = resolve("workspace");
    const linkedAncestor = resolve(workspaceRoot, "test-results");
    await expect(assertNoLinkedExtractionAncestors(
      workspaceRoot,
      resolve(workspaceRoot, "test-results", "installed-smoke", "win32"),
      {
        lstat: async (path) => ({ isSymbolicLink: () => path === linkedAncestor }),
        realpath: async (path) => path,
      },
    )).rejects.toThrow(/link|junction/i);
  });

  it("rejects a realpath escape even when no ancestor reports as a link", async () => {
    const workspaceRoot = resolve("workspace");
    const escapedAncestor = resolve(workspaceRoot, "test-results", "installed-smoke");
    await expect(assertNoLinkedExtractionAncestors(
      workspaceRoot,
      resolve(escapedAncestor, "win32"),
      {
        lstat: async () => ({ isSymbolicLink: () => false }),
        realpath: async (path) => path === escapedAncestor ? resolve("outside", "installed-smoke") : path,
      },
    )).rejects.toThrow(/escape/i);
  });

  it("captures a runtime after an operation fails and preserves cleanup failure ordering", async () => {
    const operationError = new Error("open parse failed");
    const cleanupError = new Error("exact runtime cleanup failed");
    const descriptor = {
      pid: 43_210,
      port: 43_211,
      instanceId: "installed-instance",
      controlCredential: "control",
      startedAt: "2026-08-16T10:00:00.000Z",
    };

    const failure = await withOwnedRuntimeCleanup(
      "data",
      async () => { throw operationError; },
      {
        readRuntime: async () => descriptor,
        forceStop: async () => { throw cleanupError; },
      },
    ).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([operationError, cleanupError]);
  });

  it("force-stops an exact healthy instance after its descriptor file disappears", async () => {
    const descriptor = {
      pid: 43_210,
      port: 43_211,
      instanceId: "installed-instance",
      controlCredential: "control",
      startedAt: "2026-08-16T10:00:00.000Z",
    };
    const kill = vi.fn();
    let exists = true;

    await forceStopExactRuntime("data", descriptor, {
      readRuntime: async () => null,
      runtimeHealth: async () => exists ? descriptor.instanceId : null,
      processExists: () => exists,
      kill: (pid, signal) => { kill(pid, signal); exists = false; },
      waitUntil: async (predicate) => { expect(await predicate()).toBe(true); },
    });

    expect(kill).toHaveBeenCalledWith(descriptor.pid, "SIGKILL");
  });

  it("restores the MCP manifest and aggregates restoration failures", async () => {
    const manifest = resolve("package", ".mcp.json");
    const renameFile = vi.fn(async (source: string) => {
      if (source.endsWith("installed-smoke-disabled")) throw new Error("restore failed");
    });

    const failure = await withTemporarilyUnavailableFile(
      manifest,
      async () => { throw new Error("operation failed"); },
      { rename: renameFile, access: async () => undefined },
    ).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors.map(String).join(" ")).toMatch(/operation failed/);
    expect((failure as AggregateError).errors.map(String).join(" ")).toMatch(/restore failed/);
    expect(renameFile).toHaveBeenCalledTimes(2);
  });

  it("bounds a hanging MCP close before killing the exact transport child", async () => {
    let exists = true;
    const kill = vi.fn((_pid: number, _signal: NodeJS.Signals) => { exists = false; });

    await expect(closeMcpChild({
      close: () => new Promise<void>(() => undefined),
      pid: 54_321,
      timeoutMs: 5,
      processExists: () => exists,
      kill,
      waitUntil: async (predicate) => { expect(await predicate()).toBe(true); },
    })).rejects.toThrow(/MCP close timed out/i);
    expect(kill).toHaveBeenCalledWith(54_321, "SIGKILL");
  });
});
