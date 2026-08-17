import type { RuntimeDescriptor } from "../../local-app/src/runtime.js";

export type CliFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export class TaskboardControlClient {
  constructor(
    private readonly runtime: RuntimeDescriptor,
    private readonly fetcher: CliFetch = globalThis.fetch,
  ) {}

  request(path: string, init: RequestInit = {}): Promise<Response> {
    return this.fetcher(`http://127.0.0.1:${this.runtime.port}${path}`, {
      ...init,
      headers: {
        ...Object.fromEntries(new Headers(init.headers).entries()),
        authorization: `Bearer ${this.runtime.controlCredential}`,
        "x-taskboard-instance": this.runtime.instanceId,
      },
    });
  }
}
