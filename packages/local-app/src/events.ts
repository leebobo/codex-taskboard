import type { ServerResponse } from "node:http";

import type { Invalidation } from "../../contracts/src/index.js";

const HEARTBEAT_INTERVAL_MS = 25_000;

export class InvalidationHub {
  private readonly clients = new Set<ServerResponse>();
  private version = 0;
  private readonly heartbeat: ReturnType<typeof setInterval>;

  constructor() {
    this.heartbeat = setInterval(() => {
      for (const response of this.clients) response.write(": heartbeat\n\n");
    }, HEARTBEAT_INTERVAL_MS);
    this.heartbeat.unref();
  }

  get clientCount(): number {
    return this.clients.size;
  }

  add(response: ServerResponse): void {
    this.clients.add(response);
    const remove = () => this.clients.delete(response);
    response.once("close", remove);
    response.once("error", remove);
  }

  publish(event: Omit<Invalidation, "version">): void {
    const payload = JSON.stringify({
      scope: event.scope,
      ...(event.projectId ? { projectId: event.projectId } : {}),
      ...(event.taskId ? { taskId: event.taskId } : {}),
      version: ++this.version,
    });
    for (const response of this.clients) {
      response.write(`event: invalidate\ndata: ${payload}\n\n`);
    }
  }

  close(): void {
    clearInterval(this.heartbeat);
    for (const response of this.clients) response.end();
    this.clients.clear();
  }
}
