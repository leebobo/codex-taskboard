import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { TaskboardApplication } from "../../application/src/index.js";
import { openDatabase, type DatabaseHandle } from "../../db/src/index.js";
import {
  createTaskboardHttpServer,
  type TaskboardHttpServer,
} from "../src/server.js";

const execFileAsync = promisify(execFile);

interface JsonEnvelope<T> {
  ok: true;
  data: T;
}

export interface BrowserClient {
  get<T>(path: string): Promise<T>;
  post<T = unknown>(path: string, body: unknown, csrfToken: string): Promise<T>;
  request(path: string, init?: RequestInit): Promise<Response>;
  nextEvent(): Promise<Record<string, unknown>>;
}

export interface HttpFixture {
  origin: string;
  projectPath: string;
  server: TaskboardHttpServer;
  control: {
    get<T>(path: string): Promise<T>;
    post<T>(path: string, body: unknown): Promise<T>;
    request(path: string, init?: RequestInit): Promise<Response>;
  };
  browser(exchange: Response): BrowserClient;
  close(): Promise<void>;
}

export interface HttpFixtureOptions {
  now?: () => number;
  idleTimeoutMs?: number;
  idleCheckIntervalMs?: number;
  attachmentContents?: string;
}

async function unwrap<T>(response: Response): Promise<T> {
  const value = await response.json() as JsonEnvelope<T> | { ok: false; error: { code: string; message: string } };
  if (!response.ok || !value.ok) {
    throw new Error(!value.ok ? `${value.error.code}: ${value.error.message}` : `HTTP_${response.status}`);
  }
  return value.data;
}

export async function startHttpFixture(options: HttpFixtureOptions = {}): Promise<HttpFixture> {
  const root = await mkdtemp(join(tmpdir(), "taskboard-http-"));
  const projectPath = join(root, "project");
  const attachmentRoot = join(root, "attachments");
  const attachmentPath = options.attachmentContents === undefined
    ? null
    : join(root, "selected-attachment.txt");
  await mkdir(projectPath, { recursive: true });
  if (attachmentPath && options.attachmentContents !== undefined) {
    await writeFile(attachmentPath, options.attachmentContents, "utf8");
  }
  await execFileAsync("git", ["init", projectPath]);

  let database: DatabaseHandle | undefined = openDatabase({ databasePath: ":memory:" });
  const application = new TaskboardApplication({
    database,
    storagePath: ":memory:",
    attachmentRoot,
    chooseFile: async (kind) => kind === "open_file" ? attachmentPath : null,
  });
  const server = createTaskboardHttpServer({
    application,
    runtime: {
      pid: process.pid,
      instanceId: "test-instance",
      controlCredential: "test-control",
      startedAt: "2026-08-15T00:00:00.000Z",
    },
    uiHtml: "<!doctype html><title>Taskboard test</title>",
    chooseFile: async (kind) => kind === "directory" ? projectPath : null,
    now: options.now,
    idleTimeoutMs: options.idleTimeoutMs,
    idleCheckIntervalMs: options.idleCheckIntervalMs,
  });
  const descriptor = await server.listen({ host: "127.0.0.1", port: 0 });
  const origin = `http://127.0.0.1:${descriptor.port}`;
  const controlHeaders = {
    authorization: `Bearer ${descriptor.controlCredential}`,
    "content-type": "application/json",
    "x-taskboard-instance": descriptor.instanceId,
  };
  const sseControllers = new Set<AbortController>();

  const requestControl = async <T>(path: string, init: RequestInit = {}): Promise<T> => unwrap<T>(await fetch(`${origin}${path}`, {
    ...init,
    headers: { ...controlHeaders, ...init.headers },
  }));

  let closed = false;
  return {
    origin,
    projectPath,
    server,
    control: {
      get: <T>(path: string) => requestControl<T>(path),
      post: <T>(path: string, body: unknown) => requestControl<T>(path, {
        method: "POST",
        body: JSON.stringify(body),
      }),
      request: (path: string, init: RequestInit = {}) => fetch(`${origin}${path}`, {
        ...init,
        headers: { ...controlHeaders, ...init.headers },
      }),
    },
    browser(exchange: Response): BrowserClient {
      const cookie = exchange.headers.get("set-cookie")?.split(";", 1)[0];
      if (!cookie) throw new Error("TEST_SESSION_COOKIE_MISSING");
      const browserHeaders = { cookie };
      return {
        get: async <T>(path: string) => unwrap<T>(await fetch(`${origin}${path}`, {
          headers: browserHeaders,
        })),
        post: async <T>(path: string, body: unknown, csrfToken: string) => unwrap<T>(await fetch(`${origin}${path}`, {
          method: "POST",
          headers: {
            ...browserHeaders,
            "content-type": "application/json",
            origin,
            "x-taskboard-csrf": csrfToken,
          },
          body: JSON.stringify(body),
        })),
        request: (path: string, init: RequestInit = {}) => fetch(`${origin}${path}`, {
          ...init,
          headers: { ...browserHeaders, ...init.headers },
        }),
        async nextEvent() {
          const controller = new AbortController();
          sseControllers.add(controller);
          try {
            const response = await fetch(`${origin}/api/v1/events`, {
              headers: browserHeaders,
              signal: controller.signal,
            });
            if (!response.ok || !response.body) throw new Error(`SSE_HTTP_${response.status}`);
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffered = "";
            while (true) {
              const result = await reader.read();
              if (result.done) throw new Error("SSE_CLOSED");
              buffered += decoder.decode(result.value, { stream: true });
              const boundary = buffered.indexOf("\n\n");
              if (boundary < 0) continue;
              const block = buffered.slice(0, boundary);
              const data = block.split("\n").find((line) => line.startsWith("data: "))?.slice(6);
              if (data) return JSON.parse(data) as Record<string, unknown>;
              buffered = buffered.slice(boundary + 2);
            }
          } finally {
            controller.abort();
            sseControllers.delete(controller);
          }
        },
      };
    },
    async close() {
      if (closed) return;
      closed = true;
      for (const controller of sseControllers) controller.abort();
      await server.close();
      database?.close();
      database = undefined;
      await rm(root, { recursive: true, force: true });
    },
  };
}
