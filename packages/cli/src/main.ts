import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { reviewEvidenceSchema } from "../../contracts/src/index.js";
import {
  startOrReuseServer,
  stopRuntime,
  type RuntimeResult,
} from "../../local-app/src/runtime.js";
import {
  buildOpenUrlCommand,
  getDataPaths,
  runDirect,
} from "../../platform/src/index.js";
import { CliArgumentError, parseTaskboardArgs, type TaskboardArgs } from "./args.js";
import { TaskboardControlClient } from "./client.js";

export interface CliDependencies {
  startOrReuse(): Promise<RuntimeResult>;
  stop(): Promise<void>;
  request(path: string, init?: RequestInit): Promise<Response>;
  readTextFile(path: string): Promise<string>;
  launchSystemBrowser(url: string): Promise<void>;
}

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

interface ApiErrorEnvelope {
  ok: false;
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
  correlationId?: string;
}

interface ApiSuccessEnvelope {
  ok: true;
  data: unknown;
}

type ApiEnvelope = ApiSuccessEnvelope | ApiErrorEnvelope;

class CliInputError extends Error {
  readonly code = "CLI_INPUT_INVALID";
}

function compact(value: unknown): string {
  return `${JSON.stringify(value)}\n`;
}

function success(value: unknown, json: boolean): CliResult {
  const envelope = { ok: true as const, data: value };
  return {
    exitCode: 0,
    stdout: json ? compact(envelope) : `${JSON.stringify(value, null, 2)}\n`,
    stderr: "",
  };
}

function failure(error: ApiErrorEnvelope, exitCode: number, diagnostic = ""): CliResult {
  return {
    exitCode,
    stdout: compact(error),
    stderr: diagnostic ? `${diagnostic.replace(/\s+$/, "")}\n` : "",
  };
}

function errorEnvelope(code: string, message: string, details?: Record<string, unknown>): ApiErrorEnvelope {
  return {
    ok: false,
    error: { code, message, ...(details ? { details } : {}) },
  };
}

function errorCode(error: unknown): string {
  if (error instanceof CliArgumentError) return error.code;
  if (error instanceof CliInputError) return error.code;
  if (error instanceof Error) {
    const match = /^[A-Z][A-Z0-9_]+/.exec(error.message);
    if (match) return match[0];
  }
  return "CLI_FAILED";
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.replace(/^[A-Z][A-Z0-9_]+:\s*/, "");
  return "Taskboard command failed.";
}

function pathSegment(value: string): string {
  return encodeURIComponent(value);
}

function jsonRequest(body: Record<string, unknown>): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function defined(entries: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined));
}

function isApiEnvelope(value: unknown): value is ApiEnvelope {
  if (!value || typeof value !== "object" || !("ok" in value)) return false;
  const candidate = value as Record<string, unknown>;
  if (candidate.ok === true) return "data" in candidate;
  if (candidate.ok !== false || !candidate.error || typeof candidate.error !== "object") return false;
  const error = candidate.error as Record<string, unknown>;
  return typeof error.code === "string" && typeof error.message === "string";
}

async function readEnvelope(response: Response): Promise<ApiEnvelope> {
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new Error("CLI_RESPONSE_INVALID: Taskboard returned invalid JSON.");
  }
  if (!isApiEnvelope(value)) {
    throw new Error("CLI_RESPONSE_INVALID: Taskboard returned an invalid response envelope.");
  }
  if (!response.ok && value.ok) {
    throw new Error(`CLI_HTTP_ERROR: Taskboard returned HTTP ${response.status}.`);
  }
  return value;
}

async function requestResult(
  dependencies: CliDependencies,
  path: string,
  init: RequestInit,
  json: boolean,
): Promise<CliResult> {
  const envelope = await readEnvelope(await dependencies.request(path, init));
  if (!envelope.ok) return failure(envelope, 1);
  return success(envelope.data, json);
}

function mutationBody(args: TaskboardArgs, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return defined({
    sessionId: args.sessionId,
    cwd: args.cwd,
    expectedVersion: args.expectedVersion,
    idempotencyKey: args.idempotencyKey,
    ...extra,
  });
}

async function executeCommand(args: TaskboardArgs, dependencies: CliDependencies): Promise<CliResult> {
  if (args.group === "stop") {
    await dependencies.stop();
    return success({ stopped: true }, args.json);
  }

  const runtime = await dependencies.startOrReuse();
  if (args.group === "status") {
    return success({
      status: runtime.status,
      pid: runtime.descriptor.pid,
      port: runtime.descriptor.port,
      startedAt: runtime.descriptor.startedAt,
    }, args.json);
  }

  if (args.group === "open") {
    const bootstrap = await readEnvelope(await dependencies.request(
      "/api/v1/session/bootstrap",
      jsonRequest({}),
    ));
    if (!bootstrap.ok) return failure(bootstrap, 1);
    const token = bootstrap.data && typeof bootstrap.data === "object" && "token" in bootstrap.data
      ? (bootstrap.data as { token?: unknown }).token
      : undefined;
    if (typeof token !== "string" || token.length === 0) {
      throw new Error("CLI_RESPONSE_INVALID: Bootstrap response did not include a token.");
    }
    const url = `http://127.0.0.1:${runtime.descriptor.port}/bootstrap?token=${encodeURIComponent(token)}`;
    if (args.systemBrowser) await dependencies.launchSystemBrowser(url);
    return success({
      url,
      status: runtime.status,
      pid: runtime.descriptor.pid,
      port: runtime.descriptor.port,
    }, args.json);
  }

  if (args.group === "diagnose") {
    return requestResult(dependencies, "/api/v1/diagnostics", { method: "GET" }, args.json);
  }

  if (args.group === "project") {
    if (args.command === "list") {
      return requestResult(dependencies, "/api/v1/projects", { method: "GET" }, args.json);
    }
    if (args.command === "get") {
      return requestResult(dependencies, `/api/v1/projects/${pathSegment(args.projectId!)}`, { method: "GET" }, args.json);
    }
    return requestResult(dependencies, "/api/v1/projects/bind", jsonRequest(mutationBody(args, {
      projectPath: args.projectPath,
      displayName: args.displayName,
    })), args.json);
  }

  if (args.group === "task") {
    if (args.command === "list") {
      return requestResult(dependencies, `/api/v1/tasks?projectId=${encodeURIComponent(args.projectId!)}`, { method: "GET" }, args.json);
    }
    if (args.command === "get") {
      return requestResult(dependencies, `/api/v1/tasks/${pathSegment(args.taskId!)}`, { method: "GET" }, args.json);
    }
    if (args.command === "create") {
      return requestResult(dependencies, "/api/v1/tasks", jsonRequest(mutationBody(args, {
        title: args.title,
        description: args.description,
        acceptanceCriteria: args.acceptanceCriteria ?? [],
        priority: args.priority ?? "medium",
        parentTaskId: args.parentTaskId,
        sourceTaskId: args.sourceTaskId,
      })), args.json);
    }
    const base = `/api/v1/tasks/${pathSegment(args.taskId!)}`;
    if (args.command === "start") {
      return requestResult(dependencies, `${base}/start`, jsonRequest(mutationBody(args, { baseRef: args.baseRef })), args.json);
    }
    if (args.command === "progress") {
      return requestResult(dependencies, `${base}/progress`, jsonRequest(mutationBody(args, {
        summary: args.summary,
        state: args.state,
      })), args.json);
    }
    return requestResult(dependencies, `${base}/comments`, jsonRequest(mutationBody(args, {
      body: args.body,
    })), args.json);
  }

  const taskPath = `/api/v1/tasks/${pathSegment(args.taskId!)}`;
  if (args.group === "session") {
    return requestResult(dependencies, `${taskPath}/session`, jsonRequest(mutationBody(args, {
      summary: args.summary,
      state: args.state,
      purpose: args.purpose,
    })), args.json);
  }
  if (args.group === "attention") {
    return requestResult(dependencies, `${taskPath}/attention`, jsonRequest(mutationBody(args, {
      kind: args.kind,
      message: args.message,
    })), args.json);
  }

  let evidenceInput: unknown;
  try {
    evidenceInput = JSON.parse(await dependencies.readTextFile(args.input!));
  } catch (error) {
    throw new CliInputError(`Review evidence could not be read as JSON: ${error instanceof Error ? error.message : "invalid input"}`);
  }
  const parsedEvidence = reviewEvidenceSchema.safeParse(evidenceInput);
  if (!parsedEvidence.success) {
    throw new CliInputError("Review evidence is incomplete or invalid.");
  }
  return requestResult(dependencies, `${taskPath}/review`, jsonRequest(mutationBody(args, {
    evidence: parsedEvidence.data,
  })), args.json);
}

export async function runCli(argv: string[], dependencies: CliDependencies): Promise<CliResult> {
  try {
    return await executeCommand(parseTaskboardArgs(argv), dependencies);
  } catch (error) {
    const code = errorCode(error);
    const inputFailure = code === "CLI_USAGE" || code === "CLI_INPUT_INVALID";
    const diagnostic = inputFailure ? "" : `${code}: ${errorMessage(error)}`;
    return failure(errorEnvelope(code, errorMessage(error)), inputFailure ? 2 : 1, diagnostic);
  }
}

export function createDefaultCliDependencies(
  platform: NodeJS.Platform = process.platform,
  serverEntry = resolve(dirname(fileURLToPath(import.meta.url)), "server.js"),
): CliDependencies {
  const paths = getDataPaths(platform);
  let client: TaskboardControlClient | undefined;
  return {
    startOrReuse: async () => {
      const result = await startOrReuseServer({ paths, platform, serverEntry });
      client = new TaskboardControlClient(result.descriptor);
      return result;
    },
    stop: () => stopRuntime({ paths, platform, serverEntry }),
    request: (path, init) => {
      if (!client) throw new Error("CLI_RUNTIME_UNAVAILABLE: Runtime has not been started.");
      return client.request(path, init);
    },
    readTextFile: (path) => readFile(path, "utf8"),
    launchSystemBrowser: async (url) => {
      const result = await runDirect(buildOpenUrlCommand(platform, url));
      if (result.exitCode !== 0) throw new Error("BROWSER_LAUNCH_FAILED");
    },
  };
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2), createDefaultCliDependencies()).then((result) => {
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    process.exitCode = result.exitCode;
  }).catch((error: unknown) => {
    process.stdout.write(compact(errorEnvelope("CLI_FAILED", errorMessage(error))));
    process.exitCode = 1;
  });
}
