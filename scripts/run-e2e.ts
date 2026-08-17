import { spawn } from "node:child_process";
import { resolve } from "node:path";

import { buildPlugin } from "./build-plugin.js";

const root = process.cwd();
await buildPlugin();

const playwright = spawn(
  process.execPath,
  [resolve(root, "node_modules", "@playwright", "test", "cli.js"), "test", ...process.argv.slice(2)],
  {
    cwd: root,
    env: {
      ...process.env,
      TASKBOARD_E2E_SERVER_ENTRY: resolve(root, "dist", "taskboard", "server.js"),
      TASKBOARD_E2E_CLI_ENTRY: resolve(root, "dist", "taskboard", "cli.js"),
    },
    stdio: "inherit",
    shell: false,
  },
);
const exitCode = await new Promise<number>((resolveExit, reject) => {
  playwright.once("error", reject);
  playwright.once("exit", (code, signal) => {
    if (signal) reject(new Error(`Playwright exited after signal ${signal}.`));
    else resolveExit(code ?? 1);
  });
});
process.exitCode = exitCode;
