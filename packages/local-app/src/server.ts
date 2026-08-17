import { createServer, type Server } from "node:http";

import type { TaskboardApplication } from "../../application/src/index.js";
import type { FileDialogKind } from "../../platform/src/index.js";
import { InvalidationHub } from "./events.js";
import type { SafeLogger } from "./logger.js";
import { createTaskboardRouter } from "./router.js";
import type { RuntimeDescriptor } from "./runtime.js";
import { SessionBroker } from "./security.js";

export interface TaskboardHttpServerOptions {
  application: TaskboardApplication;
  runtime: Omit<RuntimeDescriptor, "port">;
  uiHtml: string;
  chooseFile(kind: FileDialogKind): Promise<string | null>;
  logger?: SafeLogger;
  idleTimeoutMs?: number;
  idleCheckIntervalMs?: number;
  now?: () => number;
  onClose?(): Promise<void> | void;
}

export interface ListenOptions {
  host?: "127.0.0.1";
  port?: number;
}

export interface TaskboardHttpServer {
  readonly events: InvalidationHub;
  readonly descriptor: RuntimeDescriptor | null;
  readonly lastActivityAt: number;
  listen(options?: ListenOptions): Promise<RuntimeDescriptor>;
  close(): Promise<void>;
}

const DEFAULT_IDLE_TIMEOUT_MS = 15 * 60 * 1_000;

function staticHeaders(html: string) {
  return {
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(html),
    "content-security-policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'",
    "content-type": "text/html; charset=utf-8",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
  };
}

export function createTaskboardHttpServer(options: TaskboardHttpServerOptions): TaskboardHttpServer {
  const events = new InvalidationHub();
  const now = options.now ?? Date.now;
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const idleCheckIntervalMs = options.idleCheckIntervalMs ?? Math.min(30_000, Math.max(100, Math.floor(idleTimeoutMs / 2)));
  let lastActivityAt = now();
  let descriptor: RuntimeDescriptor | null = null;
  let router: ReturnType<typeof createTaskboardRouter> | undefined;
  let idleTimer: ReturnType<typeof setInterval> | undefined;
  let closePromise: Promise<void> | undefined;
  let listeningPromise: Promise<RuntimeDescriptor> | undefined;
  let activeRequests = 0;

  const server: Server = createServer((request, response) => {
    activeRequests += 1;
    response.once("close", () => { activeRequests -= 1; });
    const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (pathname === "/health" || pathname === "/bootstrap" || pathname.startsWith("/api/")) {
      if (!router) {
        response.writeHead(503, { "content-type": "application/json; charset=utf-8" });
        response.end(JSON.stringify({ ok: false, error: { code: "SERVICE_STARTING", message: "Taskboard is starting." } }));
        return;
      }
      void router(request, response);
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { allow: "GET, HEAD", "content-length": "0" });
      response.end();
      return;
    }
    const headers = staticHeaders(options.uiHtml);
    response.writeHead(200, headers);
    response.end(request.method === "HEAD" ? undefined : options.uiHtml);
  });

  const close = (): Promise<void> => {
    if (closePromise) return closePromise;
    closePromise = (async () => {
      if (idleTimer) clearInterval(idleTimer);
      events.close();
      if (server.listening) {
        await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      }
      await options.onClose?.();
    })();
    return closePromise;
  };

  const listen = (listenOptions: ListenOptions = {}): Promise<RuntimeDescriptor> => {
    if ((listenOptions.host !== undefined && listenOptions.host !== "127.0.0.1")
      || (listenOptions.port !== undefined && listenOptions.port !== 0)) {
      return Promise.reject(new Error("HTTP_LISTEN_OPTIONS_INVALID"));
    }
    if (listeningPromise) return listeningPromise;
    listeningPromise = new Promise<RuntimeDescriptor>((resolve, reject) => {
      const onError = (error: Error) => reject(error);
      server.once("error", onError);
      server.listen({ host: "127.0.0.1", port: 0 }, () => {
        server.off("error", onError);
        const address = server.address();
        if (!address || typeof address === "string") {
          reject(new Error("HTTP_LISTEN_ADDRESS_INVALID"));
          return;
        }
        descriptor = { ...options.runtime, port: address.port };
        const broker = new SessionBroker({
          controlCredential: descriptor.controlCredential,
          port: descriptor.port,
          now,
        });
        router = createTaskboardRouter({
          application: options.application,
          broker,
          events,
          runtime: descriptor,
          chooseFile: options.chooseFile,
          logger: options.logger,
          onActivity: () => { lastActivityAt = now(); },
          requestStop: () => { void close(); },
        });
        idleTimer = setInterval(() => {
          if (events.clientCount === 0 && activeRequests === 0 && now() - lastActivityAt >= idleTimeoutMs) {
            void close();
          }
        }, idleCheckIntervalMs);
        idleTimer.unref();
        resolve(descriptor);
      });
    });
    return listeningPromise;
  };

  return {
    events,
    get descriptor() { return descriptor; },
    get lastActivityAt() { return lastActivityAt; },
    listen,
    close,
  };
}
