// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import {
  subscribeToInvalidations,
  type EventSourceLike,
  type NetworkEventTarget,
} from "../src/api/event-stream.js";

class FakeEventSource implements EventSourceLike {
  static instance: FakeEventSource | undefined;
  static instances: FakeEventSource[] = [];
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;
  private listener: ((event: MessageEvent<string>) => void) | undefined;
  constructor(_url: string) { FakeEventSource.instance = this; FakeEventSource.instances.push(this); }
  addEventListener(_type: string, listener: (event: MessageEvent<string>) => void) { this.listener = listener; }
  close() { this.closed = true; }
  emit(data: unknown) { this.listener?.({ data: JSON.stringify(data) } as MessageEvent<string>); }
  emitRaw(data: string) { this.listener?.({ data } as MessageEvent<string>); }
}

class FakeNetworkTarget implements NetworkEventTarget {
  private readonly listeners = new Map<string, Set<() => void>>();
  addEventListener(type: "online" | "offline", listener: () => void) {
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }
  removeEventListener(type: "online" | "offline", listener: () => void) {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: "online" | "offline") {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }
}

describe("taskboard event stream", () => {
  it("sanitizes valid invalidations and ignores malformed identifiers", () => {
    FakeEventSource.instances = [];
    const listener = vi.fn();
    subscribeToInvalidations(listener, vi.fn(), FakeEventSource);

    FakeEventSource.instance?.emit({ scope: "task", version: 3, projectId: "p1", taskId: "t1", ignored: "value" });
    FakeEventSource.instance?.emit({ scope: "task", version: 4, projectId: " " });
    FakeEventSource.instance?.emitRaw("{not-json");

    expect(listener).toHaveBeenCalledExactlyOnceWith({ scope: "task", version: 3, projectId: "p1", taskId: "t1" });
  });

  it("reports browser offline state and reconnects with a fresh source on return", () => {
    FakeEventSource.instances = [];
    const connection = vi.fn();
    const network = new FakeNetworkTarget();
    const cleanup = subscribeToInvalidations(vi.fn(), connection, FakeEventSource, network);
    const first = FakeEventSource.instances[0]!;
    first.onopen?.(new Event("open"));

    network.emit("offline");
    expect(connection).toHaveBeenLastCalledWith(false);
    network.emit("online");

    expect(first.closed).toBe(true);
    expect(FakeEventSource.instances).toHaveLength(2);
    const second = FakeEventSource.instances[1]!;
    second.onopen?.(new Event("open"));
    expect(connection).toHaveBeenLastCalledWith(true);
    const callsAfterReconnect = connection.mock.calls.length;
    first.onerror?.(new Event("error"));
    first.onopen?.(new Event("open"));
    expect(connection).toHaveBeenCalledTimes(callsAfterReconnect);

    cleanup();
    expect(second.closed).toBe(true);
    second.onerror?.(new Event("error"));
    network.emit("online");
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(connection).toHaveBeenCalledTimes(callsAfterReconnect);
  });
});
