# Troubleshooting

## Browser does not open

Run `node .\dist\taskboard\cli.js open --json` on Windows or `node ./dist/taskboard/cli.js open --json` on macOS from the installed plugin directory. A successful response contains a complete loopback bootstrap URL. Paste that URL into Codex's built-in Browser. On surfaces without the built-in Browser, add `--system-browser` or open the returned URL in the system browser.

Confirm Node is version 22 or newer. The service never listens on a LAN address and does not use a remote MCP server.

## Service status or shutdown

Use the platform command from the setup guide with `status --json` to inspect sanitized PID, port, start time, and start/reuse status. Use `stop --json` before copying or replacing Taskboard data. Stop verifies both the recorded PID and instance challenge and never terminates an unrelated process.

## Stale runtime recovery

The CLI verifies the process and its nonce-based `/health` response before reuse. If `runtime.json` refers to a missing process, wrong instance, closed port, or failed health challenge, the controller removes only that stale descriptor under the runtime lock and starts a new service. It never kills a process merely because a stale PID was recorded.

If startup still fails, preserve the data directory and run `node .\dist\mcp\diagnose.js` on Windows or `node ./dist/mcp/diagnose.js` on macOS. The report contains only allowlisted version, platform, storage, database, Git, runtime, loopback, and UI-artifact metadata. It never includes the control credential, bootstrap tokens, task/project content, or private Codex state.

## Task creation requires project binding

The supplied `cwd` is not inside a registered project. Bind the exact local folder, confirm that path, then retry with a new idempotency key. Git is not required for an ordinary directory.

## Worktree start fails

Check that Git is available, the base ref exists, and the worktree path is unoccupied. Taskboard does not delete dirty worktrees, force-reset branches, commit, merge, or clean up automatically. Resolve the Git condition, read the latest task version, and retry with a new idempotency key.

## Session state is unknown or stale

Taskboard uses only explicit session updates with the public session ID and working directory. Ask the active Codex session to update its task progress. Taskboard does not infer activity from conversation text or private Codex storage.

## Backup import fails

The original database remains unchanged when validation, checksums, relationships, attachment staging, or transaction commit fails. Re-export an invalid ZIP. After a successful conflict-preserving merge, reconcile the imported conflict copies in the board.

## Database recovery

Run the platform `stop --json` command first. Preserve a copy of the complete Taskboard data directory, run extended diagnostics, and restore through the board import flow. Do not replace an open SQLite file or delete `-wal`/`-shm` files while the service is running. Taskboard does not make automatic snapshots.

## Optional MCP compatibility

The `codex_taskboard` entry in `.mcp.json` uses local stdio and the same application rules and data. If MCP is disabled or unavailable, browser and CLI workflows continue to work. There is no `.app.json` compatibility claim or network MCP URL.
