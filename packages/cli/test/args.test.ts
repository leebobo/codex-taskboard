import { describe, expect, it } from "vitest";

import { parseTaskboardArgs } from "../src/args.js";

describe("taskboard CLI argument parser", () => {
  it("parses the explicit task create grammar", () => {
    expect(parseTaskboardArgs([
      "task", "create", "--session-id", "s1", "--cwd", "D:/repo",
      "--title", "Add browser mode", "--description", "Local UI",
      "--priority", "high", "--idempotency-key", "create-1", "--json",
    ])).toMatchObject({
      group: "task",
      command: "create",
      sessionId: "s1",
      cwd: "D:/repo",
      title: "Add browser mode",
      description: "Local UI",
      priority: "high",
      idempotencyKey: "create-1",
      json: true,
    });
  });

  it("preserves an explicitly empty task description allowed by the HTTP contract", () => {
    expect(parseTaskboardArgs([
      "task", "create", "--session-id", "s1", "--cwd", "D:/repo",
      "--title", "Title", "--description", "", "--idempotency-key", "create-1",
    ])).toMatchObject({ description: "" });
  });

  it.each([
    [["open"], { group: "open" }],
    [["status", "--json"], { group: "status", json: true }],
    [["stop"], { group: "stop" }],
    [["diagnose"], { group: "diagnose" }],
    [["project", "list"], { group: "project", command: "list" }],
    [["project", "get", "--project-id", "p1"], { group: "project", command: "get", projectId: "p1" }],
    [["task", "list", "--project-id", "p1"], { group: "task", command: "list", projectId: "p1" }],
    [["task", "get", "--task-id", "t1"], { group: "task", command: "get", taskId: "t1" }],
  ])("parses query grammar %#", (argv, expected) => {
    expect(parseTaskboardArgs(argv as string[])).toMatchObject(expected);
  });

  it.each([
    ["project bind", ["project", "bind", "--project-path", "D:/repo", "--cwd", "D:/repo", "--idempotency-key", "k"]],
    ["task start", ["task", "start", "--task-id", "t1", "--cwd", "D:/repo", "--expected-version", "1", "--idempotency-key", "k"]],
    ["task progress", ["task", "progress", "--task-id", "t1", "--session-id", "s1", "--cwd", "D:/repo", "--expected-version", "1", "--summary", "working", "--state", "active"]],
    ["task comment", ["task", "comment", "--task-id", "t1", "--session-id", "s1", "--cwd", "D:/repo", "--body", "note"]],
    ["session update", ["session", "update", "--task-id", "t1", "--session-id", "s1", "--cwd", "D:/repo", "--expected-version", "1", "--summary", "working", "--state", "active", "--purpose", "implementation"]],
    ["attention request", ["attention", "request", "--task-id", "t1", "--session-id", "s1", "--cwd", "D:/repo", "--expected-version", "1", "--kind", "input_required", "--message", "choose"]],
    ["review submit", ["review", "submit", "--task-id", "t1", "--session-id", "s1", "--cwd", "D:/repo", "--expected-version", "1", "--input", "review.json"]],
  ])("rejects missing required mutation flags for %s", (_name, argv) => {
    expect(() => parseTaskboardArgs(argv)).toThrow(/CLI_USAGE/);
  });

  it("rejects invalid numeric and enum values", () => {
    expect(() => parseTaskboardArgs([
      "task", "progress", "--task-id", "t1", "--session-id", "s1", "--cwd", "D:/repo",
      "--expected-version", "zero", "--summary", "working", "--state", "running",
      "--idempotency-key", "k",
    ])).toThrow(/CLI_USAGE/);
  });

  it("rejects a relative structured input path", () => {
    expect(() => parseTaskboardArgs([
      "review", "submit", "--task-id", "t1", "--session-id", "s1", "--cwd", "D:/repo",
      "--expected-version", "1", "--idempotency-key", "review-1", "--input", "review.json",
    ])).toThrow(/CLI_USAGE/);
  });

  it("rejects unknown commands and flags", () => {
    expect(() => parseTaskboardArgs(["task", "delete", "--task-id", "t1"])).toThrow(/CLI_USAGE/);
    expect(() => parseTaskboardArgs(["status", "--credential", "secret"])).toThrow(/CLI_USAGE/);
  });
});
