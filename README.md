# Codex Taskboard

Codex Taskboard is an offline Kanban workspace for Codex Desktop on Windows and macOS. The default experience is a local browser application opened by the bundled CLI. The browser and CLI share one application service and local SQLite database; the bundled stdio MCP server remains available as an optional compatibility adapter.

Taskboard supports Git projects in dedicated worktrees and ordinary directories without initializing Git. Tasks can be created in the browser or from an explicit Codex request. Session associations use only the public session ID and working directory supplied by Codex; Taskboard does not read private Codex databases, transcripts, or hidden state.

## Requirements

- Node.js 22 or newer available as `node`
- Windows 10/11 or a currently supported macOS release
- Git for Git-project and worktree features; ordinary directories do not require Git
- Codex Desktop for the built-in Browser workflow

## Default workflow

Ask Codex to open Taskboard. The bundled Skill runs the CLI, starts or reuses the local service, and opens the returned one-time bootstrap URL in Codex's built-in Browser. On a surface without the built-in Browser, use the returned URL or opt into the system browser with `open --system-browser --json`.

The service binds only to `127.0.0.1` on an operating-system-selected port. Browser bootstrap tokens are short-lived and single-use; the control credential stays in the private runtime descriptor and never appears in a browser URL or diagnostic report. The service exits after 15 minutes without browser, event-stream, or CLI activity and restarts automatically on the next command.

See [Windows setup](docs/setup-windows.md) and [macOS setup](docs/setup-macos.md) for exact commands. [Troubleshooting](docs/troubleshooting.md) covers stale runtime recovery and diagnostic behavior.

## Optional MCP compatibility

`.mcp.json` retains the `codex_taskboard` stdio server for existing MCP tool and MCP Apps workflows. MCP is not required to open the browser application or run CLI commands. The plugin contains no `.app.json`, remote MCP URL, CDP control, or page injection.

## Build and verify

```powershell
npm ci
npm run check:release
```

The release gate runs static checks, bounded unit/integration tests, the production build, Playwright with at most two workers, the 100,000-task/500,000-audit performance gate, and the Windows and macOS packagers sequentially. Archives are written to `artifacts/` and contain the standalone server, CLI, single-file UI, and optional MCP bundles without source trees or `node_modules`.

## Data and recovery

Operational data stays in local SQLite plus managed attachments. ZIP export includes versioned metadata and checksums, never source checkouts or private Codex data. Import is incremental and transactional. Ordinary deletion is recoverable; permanent deletion and backup import require exact confirmation text.

Do not replace the SQLite file while the service is running. Stop Taskboard first, preserve the complete data directory, run diagnostics, and restore through the board import flow.
