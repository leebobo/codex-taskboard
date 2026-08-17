import { runStdioTaskboardServer } from "./server.js";

runStdioTaskboardServer().catch((error: unknown) => {
  process.stderr.write(`Codex Taskboard failed to start: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
});
