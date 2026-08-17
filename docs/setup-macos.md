# macOS setup

1. Install Node.js 22 or newer and verify `node --version` in Terminal. Install Git or the Xcode command line tools if Git worktrees are needed.
2. Extract `codex-taskboard-darwin-0.1.0.zip` and keep the inner `codex-taskboard` directory intact.
3. Install that directory as a personal Codex plugin, then start a new Codex task so the bundled Skill and hook are loaded.
4. Ask Codex to open Taskboard. Codex runs the CLI and opens the returned URL in its built-in Browser.

From the installed `codex-taskboard` directory, the standalone lifecycle commands are:

```bash
node ./dist/taskboard/cli.js open --json
node ./dist/taskboard/cli.js status --json
node ./dist/taskboard/cli.js stop --json
node ./dist/taskboard/cli.js diagnose --json
```

To open the macOS default browser instead of returning only the URL:

```bash
node ./dist/taskboard/cli.js open --system-browser --json
```

Extended package, storage, Git, runtime, and UI-artifact diagnostics are available without printing credentials or task content:

```bash
node ./dist/mcp/diagnose.js
```

Default data lives under `~/Library/Application Support/Codex Taskboard`. A host-provided `PLUGIN_DATA` overrides this location. Keep the SQLite database, attachments, backups, logs, diagnostics, staging files, and owner-only `runtime.json` together when preserving the data directory.

The service listens only on `127.0.0.1` at an operating-system-selected port. The URL contains a short-lived, single-use bootstrap token, not the control credential. After 15 idle minutes the service closes its event streams and database, removes its matching runtime descriptor, and exits. A later CLI command restarts it.

`.mcp.json` is retained for optional stdio MCP compatibility. MCP is not required for the browser or CLI workflow.
