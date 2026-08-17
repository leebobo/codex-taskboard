import { isAbsolute } from "node:path";
import { parseArgs } from "node:util";

export type TaskboardGroup = "open" | "status" | "stop" | "diagnose" | "project" | "task" | "session" | "attention" | "review";

export interface TaskboardArgs {
  group: TaskboardGroup;
  command?: string;
  json: boolean;
  systemBrowser?: boolean;
  projectId?: string;
  projectPath?: string;
  displayName?: string;
  taskId?: string;
  sessionId?: string;
  cwd?: string;
  title?: string;
  description?: string;
  acceptanceCriteria?: string[];
  priority?: "low" | "medium" | "high" | "urgent";
  parentTaskId?: string;
  sourceTaskId?: string;
  expectedVersion?: number;
  idempotencyKey?: string;
  baseRef?: string;
  summary?: string;
  state?: "active" | "waiting_input" | "waiting_permission" | "failed" | "complete" | "unknown";
  body?: string;
  purpose?: "implementation" | "review" | "repair" | "acceptance" | "other";
  kind?: "input_required" | "permission_required" | "execution_failed" | "stale";
  message?: string;
  input?: string;
}

export class CliArgumentError extends Error {
  readonly code = "CLI_USAGE";

  constructor(message: string) {
    super(`CLI_USAGE: ${message}`);
  }
}

const options = {
  json: { type: "boolean" },
  "system-browser": { type: "boolean" },
  "project-id": { type: "string" },
  "project-path": { type: "string" },
  "display-name": { type: "string" },
  "task-id": { type: "string" },
  "session-id": { type: "string" },
  cwd: { type: "string" },
  title: { type: "string" },
  description: { type: "string" },
  "acceptance-criterion": { type: "string", multiple: true },
  priority: { type: "string" },
  "parent-task-id": { type: "string" },
  "source-task-id": { type: "string" },
  "expected-version": { type: "string" },
  "idempotency-key": { type: "string" },
  "base-ref": { type: "string" },
  summary: { type: "string" },
  state: { type: "string" },
  body: { type: "string" },
  purpose: { type: "string" },
  kind: { type: "string" },
  message: { type: "string" },
  input: { type: "string" },
} as const;

const commands: Record<TaskboardGroup, readonly string[]> = {
  open: [],
  status: [],
  stop: [],
  diagnose: [],
  project: ["bind", "list", "get"],
  task: ["create", "list", "get", "start", "progress", "comment"],
  session: ["update"],
  attention: ["request"],
  review: ["submit"],
};

const allowedOptions: Record<string, readonly string[]> = {
  open: ["json", "system-browser"],
  status: ["json"],
  stop: ["json"],
  diagnose: ["json"],
  "project bind": ["json", "project-path", "display-name", "session-id", "cwd", "idempotency-key"],
  "project list": ["json"],
  "project get": ["json", "project-id"],
  "task create": ["json", "session-id", "cwd", "title", "description", "acceptance-criterion", "priority", "parent-task-id", "source-task-id", "idempotency-key"],
  "task list": ["json", "project-id"],
  "task get": ["json", "task-id"],
  "task start": ["json", "task-id", "session-id", "cwd", "expected-version", "idempotency-key", "base-ref"],
  "task progress": ["json", "task-id", "session-id", "cwd", "expected-version", "idempotency-key", "summary", "state"],
  "task comment": ["json", "task-id", "session-id", "cwd", "idempotency-key", "body"],
  "session update": ["json", "task-id", "session-id", "cwd", "expected-version", "idempotency-key", "summary", "state", "purpose"],
  "attention request": ["json", "task-id", "session-id", "cwd", "expected-version", "idempotency-key", "kind", "message"],
  "review submit": ["json", "task-id", "session-id", "cwd", "expected-version", "idempotency-key", "input"],
};

const requiredOptions: Record<string, readonly string[]> = {
  "project bind": ["project-path", "session-id", "cwd", "idempotency-key"],
  "project get": ["project-id"],
  "task create": ["session-id", "cwd", "title", "description", "idempotency-key"],
  "task list": ["project-id"],
  "task get": ["task-id"],
  "task start": ["task-id", "session-id", "cwd", "expected-version", "idempotency-key"],
  "task progress": ["task-id", "session-id", "cwd", "expected-version", "idempotency-key", "summary", "state"],
  "task comment": ["task-id", "session-id", "cwd", "idempotency-key", "body"],
  "session update": ["task-id", "session-id", "cwd", "expected-version", "idempotency-key", "summary", "state", "purpose"],
  "attention request": ["task-id", "session-id", "cwd", "expected-version", "idempotency-key", "kind", "message"],
  "review submit": ["task-id", "session-id", "cwd", "expected-version", "idempotency-key", "input"],
};

function nonEmpty(value: unknown, flag: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new CliArgumentError(`--${flag} must be non-empty.`);
  }
  return value;
}

function enumValue<T extends string>(value: unknown, flag: string, allowed: readonly T[]): T | undefined {
  const parsed = nonEmpty(value, flag);
  if (parsed === undefined) return undefined;
  if (!allowed.includes(parsed as T)) {
    throw new CliArgumentError(`--${flag} must be one of: ${allowed.join(", ")}.`);
  }
  return parsed as T;
}

function expectedVersion(value: unknown): number | undefined {
  const parsed = nonEmpty(value, "expected-version");
  if (parsed === undefined) return undefined;
  if (!/^[1-9]\d*$/.test(parsed)) {
    throw new CliArgumentError("--expected-version must be a positive integer.");
  }
  const number = Number(parsed);
  if (!Number.isSafeInteger(number)) {
    throw new CliArgumentError("--expected-version must be a safe positive integer.");
  }
  return number;
}

function parseRaw(argv: string[]) {
  return parseArgs({ args: argv, options, allowPositionals: true, strict: true });
}

export function parseTaskboardArgs(argv: string[]): TaskboardArgs {
  let parsed: ReturnType<typeof parseRaw>;
  try {
    parsed = parseRaw(argv);
  } catch (error) {
    throw new CliArgumentError(error instanceof Error ? error.message : "Invalid arguments.");
  }

  const [rawGroup, rawCommand, ...extraPositionals] = parsed.positionals;
  if (!rawGroup || !(rawGroup in commands)) throw new CliArgumentError("A supported command is required.");
  const group = rawGroup as TaskboardGroup;
  const supportedCommands = commands[group];
  const command = supportedCommands.length === 0 ? undefined : rawCommand;
  if (supportedCommands.length === 0 && rawCommand !== undefined) {
    throw new CliArgumentError(`${group} does not accept a subcommand.`);
  }
  if (supportedCommands.length > 0 && (!command || !supportedCommands.includes(command))) {
    throw new CliArgumentError(`${group} requires one of: ${supportedCommands.join(", ")}.`);
  }
  if (extraPositionals.length > 0) throw new CliArgumentError("Unexpected positional arguments.");

  const grammarKey = command ? `${group} ${command}` : group;
  const allowed = new Set(allowedOptions[grammarKey] ?? []);
  for (const key of Object.keys(parsed.values)) {
    if (!allowed.has(key)) throw new CliArgumentError(`--${key} is not valid for ${grammarKey}.`);
  }
  for (const flag of requiredOptions[grammarKey] ?? []) {
    const value = parsed.values[flag as keyof typeof parsed.values];
    if (value === undefined) throw new CliArgumentError(`--${flag} is required for ${grammarKey}.`);
    if (flag !== "description") nonEmpty(value, flag);
  }
  if (grammarKey === "review submit"
    && typeof parsed.values.input === "string"
    && !isAbsolute(parsed.values.input)) {
    throw new CliArgumentError("--input must be an absolute path.");
  }

  const acceptanceCriteria = parsed.values["acceptance-criterion"]?.map((item) => {
    const criterion = nonEmpty(item, "acceptance-criterion");
    if (!criterion) throw new CliArgumentError("--acceptance-criterion must be non-empty.");
    return criterion;
  });

  return {
    group,
    ...(command ? { command } : {}),
    json: parsed.values.json ?? false,
    ...(parsed.values["system-browser"] === undefined ? {} : { systemBrowser: parsed.values["system-browser"] }),
    ...(nonEmpty(parsed.values["project-id"], "project-id") === undefined ? {} : { projectId: parsed.values["project-id"] as string }),
    ...(nonEmpty(parsed.values["project-path"], "project-path") === undefined ? {} : { projectPath: parsed.values["project-path"] as string }),
    ...(nonEmpty(parsed.values["display-name"], "display-name") === undefined ? {} : { displayName: parsed.values["display-name"] as string }),
    ...(nonEmpty(parsed.values["task-id"], "task-id") === undefined ? {} : { taskId: parsed.values["task-id"] as string }),
    ...(nonEmpty(parsed.values["session-id"], "session-id") === undefined ? {} : { sessionId: parsed.values["session-id"] as string }),
    ...(nonEmpty(parsed.values.cwd, "cwd") === undefined ? {} : { cwd: parsed.values.cwd as string }),
    ...(nonEmpty(parsed.values.title, "title") === undefined ? {} : { title: parsed.values.title as string }),
    ...(parsed.values.description === undefined ? {} : { description: parsed.values.description }),
    ...(acceptanceCriteria === undefined ? {} : { acceptanceCriteria }),
    ...(enumValue(parsed.values.priority, "priority", ["low", "medium", "high", "urgent"] as const) === undefined ? {} : { priority: parsed.values.priority as TaskboardArgs["priority"] }),
    ...(nonEmpty(parsed.values["parent-task-id"], "parent-task-id") === undefined ? {} : { parentTaskId: parsed.values["parent-task-id"] as string }),
    ...(nonEmpty(parsed.values["source-task-id"], "source-task-id") === undefined ? {} : { sourceTaskId: parsed.values["source-task-id"] as string }),
    ...(expectedVersion(parsed.values["expected-version"]) === undefined ? {} : { expectedVersion: expectedVersion(parsed.values["expected-version"]) }),
    ...(nonEmpty(parsed.values["idempotency-key"], "idempotency-key") === undefined ? {} : { idempotencyKey: parsed.values["idempotency-key"] as string }),
    ...(nonEmpty(parsed.values["base-ref"], "base-ref") === undefined ? {} : { baseRef: parsed.values["base-ref"] as string }),
    ...(nonEmpty(parsed.values.summary, "summary") === undefined ? {} : { summary: parsed.values.summary as string }),
    ...(enumValue(parsed.values.state, "state", ["active", "waiting_input", "waiting_permission", "failed", "complete", "unknown"] as const) === undefined ? {} : { state: parsed.values.state as TaskboardArgs["state"] }),
    ...(nonEmpty(parsed.values.body, "body") === undefined ? {} : { body: parsed.values.body as string }),
    ...(enumValue(parsed.values.purpose, "purpose", ["implementation", "review", "repair", "acceptance", "other"] as const) === undefined ? {} : { purpose: parsed.values.purpose as TaskboardArgs["purpose"] }),
    ...(enumValue(parsed.values.kind, "kind", ["input_required", "permission_required", "execution_failed", "stale"] as const) === undefined ? {} : { kind: parsed.values.kind as TaskboardArgs["kind"] }),
    ...(nonEmpty(parsed.values.message, "message") === undefined ? {} : { message: parsed.values.message as string }),
    ...(nonEmpty(parsed.values.input, "input") === undefined ? {} : { input: parsed.values.input as string }),
  };
}
