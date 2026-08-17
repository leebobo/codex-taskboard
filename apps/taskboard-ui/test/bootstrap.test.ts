// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const extApps = vi.hoisted(() => ({
  connect: vi.fn(async () => undefined),
  transports: [] as Array<{ target: unknown; source: unknown }>,
}));

vi.mock("@modelcontextprotocol/ext-apps", () => ({
  App: class {
    connect = extApps.connect;
    getHostContext() { return undefined; }
    requestDisplayMode() { return Promise.resolve(); }
    callServerTool() { return Promise.resolve({ structuredContent: {} }); }
  },
  PostMessageTransport: class {
    constructor(target: unknown, source: unknown) { extApps.transports.push({ target, source }); }
  },
}));

import { TaskboardHttpClient } from "../src/api/http-client.js";
import { selectTaskboardClient } from "../src/bootstrap.js";
import { TaskboardMcpClient } from "../src/mcp/client.js";

beforeEach(() => {
  extApps.connect.mockClear();
  extApps.transports = [];
});

describe("taskboard bootstrap transport selection", () => {
  it("uses HTTP for a top-level host", () => {
    const host = {} as Window;
    Object.defineProperty(host, "parent", { value: host });

    expect(selectTaskboardClient(host)).toBeInstanceOf(TaskboardHttpClient);
    expect(extApps.transports).toEqual([]);
  });

  it("uses MCP and the iframe parent for PostMessage transport", async () => {
    const parent = {} as Window;
    const host = { parent } as Window;

    const client = selectTaskboardClient(host);
    expect(client).toBeInstanceOf(TaskboardMcpClient);
    await client.connect?.();

    expect(extApps.transports).toEqual([{ target: parent, source: parent }]);
    expect(extApps.connect).toHaveBeenCalledOnce();
  });
});
