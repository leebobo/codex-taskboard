import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import { z } from "zod";

import type { OperationContext, TaskboardApplication } from "../../application/src/index.js";
import {
  acceptReviewRequestSchema,
  addAttachmentRequestSchema,
  addCommentRequestSchema,
  archiveTasksRequestSchema,
  attentionRequestSchema,
  browserBindProjectSchema,
  browserCreateTaskSchema,
  confirmImportRequestSchema,
  confirmPurgeRequestSchema,
  controlBindProjectSchema,
  controlCreateTaskSchema,
  createColumnRequestSchema,
  duplicateTaskRequestSchema,
  exportBackupRequestSchema,
  markReadRequestSchema,
  moveTaskRequestSchema,
  moveTasksRequestSchema,
  prepareEmptyRecycleBinRequestSchema,
  prepareImportRequestSchema,
  preparePurgeRequestSchema,
  progressRequestSchema,
  rejectReviewRequestSchema,
  reorderColumnRequestSchema,
  restoreTaskRequestSchema,
  sessionBootstrapRequestSchema,
  sessionHeartbeatRequestSchema,
  softDeleteRequestSchema,
  startTaskRequestSchema,
  stopServerRequestSchema,
  submitReviewRequestSchema,
  updateColumnRequestSchema,
  updateSessionRequestSchema,
  updateTaskRequestSchema,
  type Invalidation,
} from "../../contracts/src/index.js";
import { DomainError } from "../../domain/src/index.js";
import type { FileDialogKind } from "../../platform/src/index.js";
import { InvalidationHub } from "./events.js";
import type { SafeLogger } from "./logger.js";
import type { RuntimeDescriptor } from "./runtime.js";
import { SessionBroker, type BrowserSession } from "./security.js";

export const JSON_BODY_LIMIT = 1024 * 1024;

type AuthenticatedRequest =
  | { kind: "browser"; session: BrowserSession; context: OperationContext }
  | { kind: "control"; context: OperationContext };

interface RouteContext {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  params: Record<string, string>;
  auth?: AuthenticatedRequest;
}

interface RouteResult {
  data?: unknown;
  status?: number;
  raw?: unknown;
  invalidation?: Omit<Invalidation, "version">;
  handled?: boolean;
}

type RouteHandler = (context: RouteContext) => Promise<RouteResult> | RouteResult;

export interface TaskboardRouterOptions {
  application: TaskboardApplication;
  broker: SessionBroker;
  events: InvalidationHub;
  runtime: RuntimeDescriptor;
  chooseFile(kind: FileDialogKind): Promise<string | null>;
  logger?: SafeLogger;
  onActivity(): void;
  requestStop(): void;
}

class HttpAdapterError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

function header(request: IncomingMessage, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function sessionCookie(request: IncomingMessage): string | undefined {
  const raw = header(request, "cookie");
  if (!raw) return undefined;
  for (const pair of raw.split(";")) {
    const [name, ...parts] = pair.trim().split("=");
    if (name === "taskboard_session") {
      try {
        return decodeURIComponent(parts.join("="));
      } catch {
        throw new HttpAdapterError("SESSION_INVALID", "Browser session authentication failed.", 401);
      }
    }
  }
  return undefined;
}

function requireLoopback(request: IncomingMessage): void {
  const address = request.socket.remoteAddress;
  if (address !== "127.0.0.1" && address !== "::1" && address !== "::ffff:127.0.0.1") {
    throw new HttpAdapterError("REMOTE_ADDRESS_INVALID", "Only loopback requests are accepted.", 403);
  }
}

function requireHost(request: IncomingMessage, port: number): void {
  const host = header(request, "host");
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
    throw new HttpAdapterError("HOST_INVALID", "Request Host is not the active loopback server.", 403);
  }
}

function bearerCredential(request: IncomingMessage): string | undefined {
  const authorization = header(request, "authorization");
  const match = authorization?.match(/^Bearer ([^\s]+)$/);
  return match?.[1];
}

function authenticate(
  request: IncomingMessage,
  options: TaskboardRouterOptions,
  mutation: boolean,
): AuthenticatedRequest {
  const authorization = header(request, "authorization");
  if (authorization !== undefined) {
    if (header(request, "x-taskboard-instance") !== options.runtime.instanceId) {
      throw new HttpAdapterError("INSTANCE_INVALID", "Runtime instance authentication failed.", 401);
    }
    options.broker.validateControlRequest(bearerCredential(request));
    return { kind: "control", context: { actor: "codex", source: "cli" } };
  }
  const session = options.broker.validateBrowserRequest(sessionCookie(request), {
    host: header(request, "host"),
    origin: header(request, "origin"),
    csrf: header(request, "x-taskboard-csrf"),
    mutation,
  });
  return {
    kind: "browser",
    session,
    context: { actor: "user", source: "browser" },
  };
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const contentType = header(request, "content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "application/json") {
    throw new HttpAdapterError("CONTENT_TYPE_INVALID", "JSON requests require application/json.", 415);
  }
  const declaredLength = Number(header(request, "content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > JSON_BODY_LIMIT) {
    throw new HttpAdapterError("REQUEST_BODY_TOO_LARGE", "JSON request body exceeds 1 MiB.", 413);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.byteLength;
    if (size > JSON_BODY_LIMIT) {
      throw new HttpAdapterError("REQUEST_BODY_TOO_LARGE", "JSON request body exceeds 1 MiB.", 413);
    }
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new HttpAdapterError("VALIDATION_ERROR", "Request body is not valid JSON.", 400);
  }
}

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
  });
  response.end(body);
}

function routePattern(template: string): RegExp {
  const escaped = template.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped.replace(/:([A-Za-z][A-Za-z0-9]*)/g, "(?<$1>[^/]+)")}$`);
}

function matchRoute(template: string, pathname: string): Record<string, string> | null {
  const match = routePattern(template).exec(pathname);
  if (!match) return null;
  return Object.fromEntries(Object.entries(match.groups ?? {}).map(([key, value]) => [key, decodeURIComponent(value)]));
}

function authContext(context: RouteContext): AuthenticatedRequest {
  if (!context.auth) throw new HttpAdapterError("AUTHENTICATION_REQUIRED", "Authentication is required.", 401);
  return context.auth;
}

function sessionOperationContext(auth: AuthenticatedRequest, body: { sessionId: string; cwd: string }): OperationContext {
  return auth.kind === "control"
    ? { actor: "codex", source: "cli", session: { sessionId: body.sessionId, cwd: body.cwd } }
    : auth.context;
}

function mapError(error: unknown): { status: number; body: unknown; log?: { correlationId: string; message: string } } {
  if (error instanceof z.ZodError) {
    return {
      status: 400,
      body: {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Request validation failed.",
          details: { issues: error.issues.map(({ code, path, message }) => ({ code, path, message })) },
        },
      },
    };
  }
  if (error instanceof HttpAdapterError) {
    return {
      status: error.status,
      body: {
        ok: false,
        error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) },
      },
    };
  }
  const errorCode = error instanceof DomainError ? error.code : error instanceof Error ? error.message : "INTERNAL_ERROR";
  if (error instanceof DomainError) {
    const status = error.code === "VERSION_CONFLICT" || error.code === "GIT_BRANCH_COLLISION"
      ? 409
      : error.code === "WORKTREE_PERMISSION_DENIED"
        ? 403
      : error.code === "TASK_NOT_FOUND"
        ? 404
        : error.code === "USER_ACCEPTANCE_REQUIRED"
          ? 403
          : 400;
    return {
      status,
      body: { ok: false, error: { code: error.code, message: error.message, details: error.details } },
    };
  }
  const knownStatus = new Map<string, number>([
    ["CONTROL_INVALID", 401], ["SESSION_INVALID", 401], ["BOOTSTRAP_INVALID", 401],
    ["HOST_INVALID", 403], ["ORIGIN_INVALID", 403], ["CSRF_INVALID", 403],
    ["TASK_NOT_FOUND", 404], ["PROJECT_NOT_FOUND", 404],
    ["CONFIRMATION_TOKEN_INVALID", 400], ["TASK_NOT_IN_RECYCLE_BIN", 400],
    ["RECYCLE_BIN_EMPTY", 400], ["PURGE_SELECTION_INVALID", 400],
    ["PURGE_CONFIRMATION_INVALID", 400], ["BACKUP_SELECTION_INVALID", 400],
    ["BACKUP_CONFIRMATION_INVALID", 400], ["ATTACHMENT_FILE_REQUIRED", 400],
    ["ATTACHMENT_TOO_LARGE", 400],
  ]);
  const status = knownStatus.get(errorCode);
  if (status) {
    return { status, body: { ok: false, error: { code: errorCode, message: errorCode } } };
  }
  const correlationId = randomUUID();
  return {
    status: 500,
    body: {
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "Unexpected Taskboard server error." },
      correlationId,
    },
    log: { correlationId, message: "Unexpected HTTP adapter error." },
  };
}

export function createTaskboardRouter(options: TaskboardRouterOptions) {
  const body = async <T>(context: RouteContext, schema: z.ZodType<T>): Promise<T> => schema.parse(await readJson(context.request));
  const taskId = (context: RouteContext) => context.params.taskId!;
  const columnId = (context: RouteContext) => context.params.columnId!;
  const browserCommentSchema = addCommentRequestSchema.omit({ sessionId: true, cwd: true });

  const routes: Record<string, RouteHandler> = {
    "GET /health": () => ({ raw: { instanceId: options.runtime.instanceId } }),
    "GET /bootstrap": (context) => {
      const token = context.url.searchParams.get("token");
      if (!token) throw new HttpAdapterError("BOOTSTRAP_INVALID", "Bootstrap token is required.", 401);
      const exchange = options.broker.exchangeBootstrap(token);
      context.response.writeHead(303, {
        "cache-control": "no-store",
        location: "/",
        "set-cookie": exchange.cookie,
      });
      context.response.end();
      return { handled: true };
    },
    "POST /api/v1/session/bootstrap": async (context) => {
      sessionBootstrapRequestSchema.parse(await readJson(context.request));
      const credential = bearerCredential(context.request);
      return { data: { token: options.broker.mintBootstrap(credential!) } };
    },
    "GET /api/v1/session": (context) => {
      const auth = authContext(context);
      if (auth.kind !== "browser") throw new HttpAdapterError("BROWSER_SESSION_REQUIRED", "Browser session is required.", 401);
      return { data: { csrfToken: auth.session.csrfToken, expiresAt: auth.session.expiresAt } };
    },
    "POST /api/v1/session/heartbeat": async (context) => {
      sessionHeartbeatRequestSchema.parse(await readJson(context.request));
      if (authContext(context).kind !== "browser") throw new HttpAdapterError("BROWSER_SESSION_REQUIRED", "Browser session is required.", 401);
      return { data: { active: true } };
    },
    "GET /api/v1/events": (context) => {
      if (authContext(context).kind !== "browser") throw new HttpAdapterError("BROWSER_SESSION_REQUIRED", "Browser session is required.", 401);
      context.response.writeHead(200, {
        "cache-control": "no-cache, no-store",
        connection: "keep-alive",
        "content-type": "text/event-stream; charset=utf-8",
        "x-accel-buffering": "no",
      });
      context.response.write(": connected\n\n");
      options.events.add(context.response);
      context.response.once("close", options.onActivity);
      return { handled: true };
    },
    "GET /api/v1/diagnostics": () => ({ data: options.application.diagnostics.snapshot() }),
    "POST /api/v1/control/stop": async (context) => {
      const parsed = stopServerRequestSchema.parse(await readJson(context.request));
      if (authContext(context).kind !== "control") throw new HttpAdapterError("CONTROL_REQUIRED", "Control authentication is required.", 401);
      if ("instanceId" in parsed) {
        if (parsed.instanceId !== options.runtime.instanceId) {
          throw new HttpAdapterError("INSTANCE_INVALID", "Runtime instance authentication failed.", 401);
        }
        options.broker.validateControlRequest(parsed.controlCredential);
      }
      context.response.once("finish", options.requestStop);
      return { data: { stopping: true } };
    },
    "GET /api/v1/projects": () => ({ data: options.application.tasks.listProjects() }),
    "GET /api/v1/projects/:projectId": (context) => {
      const project = options.application.tasks.listProjects().find((item) => item.id === context.params.projectId);
      if (!project) throw new HttpAdapterError("PROJECT_NOT_FOUND", "Project does not exist.", 404);
      return { data: project };
    },
    "GET /api/v1/board": (context) => ({ data: options.application.board.snapshot(context.url.searchParams.get("projectId")) }),
    "GET /api/v1/tasks": (context) => {
      const projectId = z.string().trim().min(1).parse(context.url.searchParams.get("projectId"));
      return { data: options.application.tasks.listTasks(projectId) };
    },
    "GET /api/v1/tasks/:taskId": async (context) => ({ data: await options.application.board.detail(taskId(context)) }),
    "GET /api/v1/search": (context) => ({ data: options.application.board.search(z.string().trim().min(1).parse(context.url.searchParams.get("query"))) }),
    "GET /api/v1/recycle-bin": () => ({ data: options.application.board.recycleBin() }),
    "POST /api/v1/projects/bind": async (context) => {
      const auth = authContext(context);
      if (auth.kind === "browser") {
        const parsed = await body(context, browserBindProjectSchema);
        const projectPath = await options.chooseFile("directory");
        if (!projectPath) return { data: { cancelled: true } };
        const result = await options.application.tasks.bindProject({ ...parsed, projectPath }, auth.context);
        return { data: result, invalidation: { scope: "projects", projectId: result.project.id } };
      }
      const parsed = await body(context, controlBindProjectSchema);
      const result = await options.application.tasks.bindProject(parsed, sessionOperationContext(auth, parsed));
      return { data: result, invalidation: { scope: "projects", projectId: result.project.id } };
    },
    "POST /api/v1/tasks": async (context) => {
      const auth = authContext(context);
      if (auth.kind === "browser") {
        const parsed = await body(context, browserCreateTaskSchema);
        const result = await options.application.tasks.createTask({
          ...parsed,
          acceptanceCriteria: parsed.acceptanceCriteria ?? [],
          priority: parsed.priority ?? "medium",
        }, auth.context);
        return { status: 201, data: result, invalidation: { scope: "task", projectId: result.project.id, taskId: result.task.id } };
      }
      const parsed = await body(context, controlCreateTaskSchema);
      const result = await options.application.tasks.createTask({
        ...parsed,
        acceptanceCriteria: parsed.acceptanceCriteria ?? [],
        priority: parsed.priority ?? "medium",
      }, sessionOperationContext(auth, parsed));
      return { status: 201, data: result, invalidation: { scope: "task", projectId: result.project.id, taskId: result.task.id } };
    },
    "PATCH /api/v1/tasks/:taskId": async (context) => {
      const result = options.application.tasks.updateTask({ taskId: taskId(context), ...await body(context, updateTaskRequestSchema) }, authContext(context).context);
      return { data: result, invalidation: { scope: "task", projectId: result.task.projectId, taskId: result.task.id } };
    },
    "POST /api/v1/tasks/:taskId/move": async (context) => {
      const result = options.application.board.moveTask({ taskId: taskId(context), ...await body(context, moveTaskRequestSchema) }, authContext(context).context);
      return { data: result, invalidation: { scope: "board", projectId: result.selectedProjectId ?? undefined, taskId: taskId(context) } };
    },
    "POST /api/v1/tasks/move-batch": async (context) => {
      const parsed = await body(context, moveTasksRequestSchema);
      const result = options.application.board.moveTasks(parsed, authContext(context).context);
      return { data: result, invalidation: { scope: "board", projectId: result.selectedProjectId ?? undefined } };
    },
    "POST /api/v1/tasks/mark-read": async (context) => {
      const parsed = await body(context, markReadRequestSchema);
      const result = options.application.board.markRead(parsed, authContext(context).context);
      return { data: result, invalidation: { scope: "board", projectId: result.selectedProjectId ?? undefined } };
    },
    "POST /api/v1/tasks/archive": async (context) => {
      const parsed = await body(context, archiveTasksRequestSchema);
      const result = options.application.board.archiveTasks(parsed, authContext(context).context);
      return { data: result, invalidation: { scope: "board", projectId: result.selectedProjectId ?? undefined } };
    },
    "POST /api/v1/tasks/:taskId/duplicate": async (context) => {
      const result = options.application.board.duplicateTask({ taskId: taskId(context), ...await body(context, duplicateTaskRequestSchema) }, authContext(context).context);
      return { data: result, invalidation: { scope: "board", projectId: result.selectedProjectId ?? undefined } };
    },
    "POST /api/v1/tasks/:taskId/delete": async (context) => {
      const result = options.application.board.softDelete({ taskId: taskId(context), ...await body(context, softDeleteRequestSchema) }, authContext(context).context);
      return { data: result, invalidation: { scope: "recycle", projectId: result.selectedProjectId ?? undefined, taskId: taskId(context) } };
    },
    "POST /api/v1/tasks/:taskId/restore": async (context) => {
      const result = options.application.board.restoreTask({ taskId: taskId(context), ...await body(context, restoreTaskRequestSchema) }, authContext(context).context);
      return { data: result, invalidation: { scope: "recycle", projectId: result.selectedProjectId ?? undefined, taskId: taskId(context) } };
    },
    "POST /api/v1/tasks/:taskId/purge/prepare": async (context) => {
      preparePurgeRequestSchema.parse(await readJson(context.request));
      return { data: options.application.board.preparePurge({ taskId: taskId(context) }) };
    },
    "POST /api/v1/recycle-bin/purge/prepare": async (context) => {
      prepareEmptyRecycleBinRequestSchema.parse(await readJson(context.request));
      return { data: options.application.board.prepareEmptyRecycleBin() };
    },
    "POST /api/v1/purge/confirm": async (context) => {
      const result = await options.application.board.confirmPurge(await body(context, confirmPurgeRequestSchema), authContext(context).context);
      return { data: result, invalidation: { scope: "recycle", projectId: result.selectedProjectId ?? undefined } };
    },
    "POST /api/v1/tasks/:taskId/start": async (context) => {
      const auth = authContext(context);
      const parsed = await body(context, startTaskRequestSchema);
      const result = await options.application.tasks.startTask({ taskId: taskId(context), ...parsed }, sessionOperationContext(auth, parsed));
      return { data: result, invalidation: { scope: "task", projectId: result.task.projectId, taskId: result.task.id } };
    },
    "POST /api/v1/tasks/:taskId/progress": async (context) => {
      const auth = authContext(context);
      const parsed = await body(context, progressRequestSchema);
      const result = await options.application.tasks.updateProgress({ taskId: taskId(context), ...parsed }, sessionOperationContext(auth, parsed));
      return { data: result, invalidation: { scope: "task", projectId: result.task.projectId, taskId: result.task.id } };
    },
    "POST /api/v1/tasks/:taskId/session": async (context) => {
      const auth = authContext(context);
      const parsed = await body(context, updateSessionRequestSchema);
      const result = await options.application.tasks.updateSession({ taskId: taskId(context), ...parsed }, sessionOperationContext(auth, parsed));
      return { data: result, invalidation: { scope: "task", projectId: result.task.projectId, taskId: result.task.id } };
    },
    "POST /api/v1/tasks/:taskId/comments": async (context) => {
      const auth = authContext(context);
      const parsed = auth.kind === "control"
        ? await body(context, addCommentRequestSchema)
        : await body(context, browserCommentSchema);
      const result = options.application.tasks.addComment({ taskId: taskId(context), ...parsed }, auth.kind === "control" ? sessionOperationContext(auth, parsed as z.infer<typeof addCommentRequestSchema>) : auth.context);
      return { data: result, invalidation: { scope: "task", projectId: result.task.projectId, taskId: result.task.id } };
    },
    "POST /api/v1/tasks/:taskId/attention": async (context) => {
      const auth = authContext(context);
      const parsed = await body(context, attentionRequestSchema);
      const result = options.application.tasks.requestAttention({ taskId: taskId(context), ...parsed }, sessionOperationContext(auth, parsed));
      return { data: result, invalidation: { scope: "task", projectId: result.task.projectId, taskId: result.task.id } };
    },
    "POST /api/v1/tasks/:taskId/review": async (context) => {
      const auth = authContext(context);
      const parsed = await body(context, submitReviewRequestSchema);
      const result = await options.application.tasks.submitReview({ taskId: taskId(context), ...parsed }, sessionOperationContext(auth, parsed));
      return { data: result, invalidation: { scope: "task", projectId: result.task.projectId, taskId: result.task.id } };
    },
    "POST /api/v1/tasks/:taskId/review/accept": async (context) => {
      const result = options.application.board.acceptReview({ taskId: taskId(context), ...await body(context, acceptReviewRequestSchema) }, authContext(context).context);
      return { data: result, invalidation: { scope: "task", projectId: result.selectedProjectId ?? undefined, taskId: taskId(context) } };
    },
    "POST /api/v1/tasks/:taskId/review/reject": async (context) => {
      const result = options.application.board.rejectReview({ taskId: taskId(context), ...await body(context, rejectReviewRequestSchema) }, authContext(context).context);
      return { data: result, invalidation: { scope: "task", projectId: result.selectedProjectId ?? undefined, taskId: taskId(context) } };
    },
    "POST /api/v1/tasks/:taskId/attachments": async (context) => {
      addAttachmentRequestSchema.parse(await readJson(context.request));
      const id = taskId(context);
      const result = await options.application.attachments.add(id, authContext(context).context);
      const data = "cancelled" in result ? result : await options.application.board.detail(id);
      return { data, invalidation: { scope: "task", taskId: id } };
    },
    "POST /api/v1/backups/export": async (context) => {
      exportBackupRequestSchema.parse(await readJson(context.request));
      return { data: await options.application.backups.exportBackup(authContext(context).context) };
    },
    "POST /api/v1/backups/import/prepare": async (context) => {
      prepareImportRequestSchema.parse(await readJson(context.request));
      return { data: await options.application.backups.prepareImport(authContext(context).context) };
    },
    "POST /api/v1/backups/import/confirm": async (context) => {
      const result = await options.application.backups.confirmImport(await body(context, confirmImportRequestSchema), authContext(context).context);
      return { data: result, invalidation: { scope: "board" } };
    },
    "POST /api/v1/columns": async (context) => {
      const result = options.application.board.createCustomColumn(await body(context, createColumnRequestSchema), authContext(context).context);
      return { status: 201, data: result, invalidation: { scope: "board", projectId: result.selectedProjectId ?? undefined } };
    },
    "PATCH /api/v1/columns/:columnId": async (context) => {
      const result = options.application.board.updateColumn({ columnId: columnId(context), ...await body(context, updateColumnRequestSchema) }, authContext(context).context);
      return { data: result, invalidation: { scope: "board", projectId: result.selectedProjectId ?? undefined } };
    },
    "POST /api/v1/columns/:columnId/reorder": async (context) => {
      const result = options.application.board.reorderColumn({ columnId: columnId(context), ...await body(context, reorderColumnRequestSchema) }, authContext(context).context);
      return { data: result, invalidation: { scope: "board", projectId: result.selectedProjectId ?? undefined } };
    },
  };

  const compiled = Object.entries(routes).map(([key, handler]) => {
    const separator = key.indexOf(" ");
    const method = key.slice(0, separator);
    const template = key.slice(separator + 1);
    return { method, template, handler };
  });

  return async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      requireLoopback(request);
      requireHost(request, options.runtime.port);
      const url = new URL(request.url ?? "/", `http://127.0.0.1:${options.runtime.port}`);
      let matched: { handler: RouteHandler; params: Record<string, string> } | undefined;
      for (const candidate of compiled) {
        if (candidate.method !== request.method) continue;
        const params = matchRoute(candidate.template, url.pathname);
        if (params) { matched = { handler: candidate.handler, params }; break; }
      }
      if (!matched && request.method === "GET" && url.pathname === "/api/v1/health") {
        matched = { handler: routes["GET /health"]!, params: {} };
      }
      if (!matched) throw new HttpAdapterError("ROUTE_NOT_FOUND", "Route does not exist.", 404);

      const publicRoute = request.method === "GET" && (url.pathname === "/health" || url.pathname === "/api/v1/health" || url.pathname === "/bootstrap");
      const auth = publicRoute ? undefined : authenticate(request, options, request.method !== "GET" && request.method !== "HEAD");
      if (auth) options.onActivity();
      const result = await matched.handler({ request, response, url, params: matched.params, auth });
      if (result.handled) return;
      if (result.invalidation) options.events.publish(result.invalidation);
      if (result.raw !== undefined) sendJson(response, result.status ?? 200, result.raw);
      else sendJson(response, result.status ?? 200, { ok: true, data: result.data ?? null });
    } catch (error) {
      if (response.headersSent) {
        response.end();
        return;
      }
      const mapped = mapError(error);
      if (mapped.log && options.logger) {
        await options.logger.write({
          level: "error",
          code: "INTERNAL_ERROR",
          adapter: header(request, "authorization") ? "cli" : "browser",
          correlationId: mapped.log.correlationId,
          message: mapped.log.message,
        }).catch(() => undefined);
      }
      sendJson(response, mapped.status, mapped.body);
    }
  };
}
