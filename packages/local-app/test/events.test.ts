import { EventEmitter } from "node:events";

import { describe, expect, it, vi } from "vitest";

import { InvalidationHub } from "../src/events.js";

class ResponseDouble extends EventEmitter {
  readonly chunks: string[] = [];
  ended = false;
  write(chunk: string) { this.chunks.push(chunk); return true; }
  end() { this.ended = true; }
}

describe("InvalidationHub", () => {
  it("emits increasing metadata-only invalidations and removes closed clients", () => {
    const hub = new InvalidationHub();
    const response = new ResponseDouble();
    hub.add(response as never);

    hub.publish({
      scope: "task",
      projectId: "project-1",
      taskId: "task-1",
      title: "secret title",
      description: "secret description",
      controlCredential: "secret credential",
    } as never);
    response.emit("close");
    hub.publish({ scope: "projects" });

    expect(response.chunks.join("")).toContain('data: {"scope":"task","projectId":"project-1","taskId":"task-1","version":1}');
    expect(response.chunks.join("")).not.toContain('"version":2');
    expect(response.chunks.join("")).not.toContain("secret title");
    expect(response.chunks.join("")).not.toContain("secret description");
    expect(response.chunks.join("")).not.toContain("secret credential");
    expect(hub.clientCount).toBe(0);
    hub.close();
  });

  it("writes a comment heartbeat every 25 seconds", () => {
    vi.useFakeTimers();
    try {
      const hub = new InvalidationHub();
      const response = new ResponseDouble();
      hub.add(response as never);
      vi.advanceTimersByTime(25_000);
      expect(response.chunks).toContain(": heartbeat\n\n");
      hub.close();
      expect(response.ended).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
