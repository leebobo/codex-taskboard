import type { Invalidation } from "./types.js";

export interface EventSourceLike {
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
  close(): void;
  onopen: ((event: Event) => void) | null;
  onerror: ((event: Event) => void) | null;
}

export type EventSourceFactory = new (url: string) => EventSourceLike;

export interface NetworkEventTarget {
  addEventListener(type: "online" | "offline", listener: () => void): void;
  removeEventListener(type: "online" | "offline", listener: () => void): void;
}

function parseInvalidation(value: unknown): Invalidation | undefined {
  if (!value || typeof value !== "object") return undefined;
  const event = value as Record<string, unknown>;
  if (typeof event.version !== "number" || !Number.isInteger(event.version) || event.version < 0
    || typeof event.scope !== "string" || !["board", "task", "projects", "search", "recycle", "service"].includes(event.scope)) return undefined;
  if ((event.projectId !== undefined && (typeof event.projectId !== "string" || !event.projectId.trim()))
    || (event.taskId !== undefined && (typeof event.taskId !== "string" || !event.taskId.trim()))) return undefined;
  return {
    scope: event.scope as Invalidation["scope"],
    version: event.version,
    ...(typeof event.projectId === "string" ? { projectId: event.projectId } : {}),
    ...(typeof event.taskId === "string" ? { taskId: event.taskId } : {}),
  };
}

function browserNetworkTarget(): NetworkEventTarget | undefined {
  return typeof window === "undefined" ? undefined : window;
}

export function subscribeToInvalidations(
  listener: (event: Invalidation) => void,
  onConnectionChange: (connected: boolean) => void,
  EventSourceConstructor: EventSourceFactory = EventSource,
  networkTarget: NetworkEventTarget | undefined = browserNetworkTarget(),
): () => void {
  let source: EventSourceLike | undefined;
  let closed = false;

  const connect = () => {
    if (closed) return;
    const next = new EventSourceConstructor("/api/v1/events");
    source = next;
    next.onopen = () => { if (!closed && source === next) onConnectionChange(true); };
    next.onerror = () => { if (!closed && source === next) onConnectionChange(false); };
    next.addEventListener("invalidate", (event) => {
      if (closed || source !== next) return;
      try {
        const parsed: unknown = JSON.parse(event.data);
        const invalidation = parseInvalidation(parsed);
        if (invalidation) listener(invalidation);
      } catch { /* Ignore malformed events. */ }
    });
  };
  const closeCurrent = () => {
    const current = source;
    source = undefined;
    current?.close();
  };
  const offline = () => {
    if (closed) return;
    closeCurrent();
    onConnectionChange(false);
  };
  const online = () => {
    if (closed) return;
    closeCurrent();
    connect();
  };

  networkTarget?.addEventListener("offline", offline);
  networkTarget?.addEventListener("online", online);
  connect();
  return () => {
    if (closed) return;
    closed = true;
    networkTarget?.removeEventListener("offline", offline);
    networkTarget?.removeEventListener("online", online);
    closeCurrent();
  };
}
