import { TaskboardHttpClient } from "./api/http-client.js";
import type { TaskboardApi } from "./api/types.js";
import { TaskboardMcpClient } from "./mcp/client.js";

export function selectTaskboardClient(host: Window = window): TaskboardApi {
  return host.parent === host
    ? new TaskboardHttpClient()
    : new TaskboardMcpClient(host.parent);
}
