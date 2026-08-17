import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";
import { buildMcp } from "../../scripts/build-mcp.js";

describe("packaged MCP startup", () => {
  it("starts the built service over stdio with an isolated data root", async () => {
    const dataRoot = await mkdtemp(join(tmpdir(), "codex-taskboard-startup-"));
    const buildRoot = await mkdtemp(join(tmpdir(), "codex-taskboard-build-"));
    await buildMcp(buildRoot);
    const client = new Client({ name: "startup-test", version: "1.0.0" }, { capabilities: {} });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [resolve(buildRoot, "server.js")],
      env: { ...process.env, PLUGIN_DATA: dataRoot, TASKBOARD_UI_PATH: resolve("apps/taskboard-ui/index.html") }
    });
    await client.connect(transport);
    const tools = await client.listTools();
    expect(tools.tools).toContainEqual(expect.objectContaining({ name: "open_taskboard" }));
    expect(tools.tools).toContainEqual(expect.objectContaining({ name: "taskboard_create_task" }));
    await client.close();
  }, 20_000);
});
