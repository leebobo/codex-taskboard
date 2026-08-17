# Codex Taskboard

[简体中文](README.md) | English

Codex Taskboard is an offline Kanban workspace for Codex Desktop. It keeps local projects, tasks, Git worktrees, and explicit Codex session progress in one place on Windows and macOS.

## Project status

> [!IMPORTANT]
> The project is preparing its first open-source release, and GitHub Releases does not contain a downloadable package yet. Once published, regular users will be able to download a Windows or macOS archive from [Releases](https://github.com/leebobo/codex-taskboard/releases). For now, build the package from source using the steps below.

## Highlights

- Create, order, filter, and track tasks on a Kanban board with customizable workflow columns.
- Manage both Git projects and ordinary folders; ordinary folders are never initialized as Git repositories automatically.
- Create dedicated Git worktrees for tasks, with branch, path, and workspace checks before execution.
- Associate tasks with explicitly supplied Codex session IDs and working directories without reading private Codex databases, transcripts, or hidden state.
- Use global search, attachments, comments, audit history, a recycle bin, and unread state.
- Export local data to checksum-protected ZIP files and import it incrementally while preserving conflict copies.
- Use the local browser application by default, with an optional stdio MCP server for compatibility with existing workflows.

## Requirements

- Node.js 22 or newer, available through `node --version`.
- Windows 10/11 or a currently supported macOS release.
- Git for Git-project and worktree features; ordinary folders do not require Git.
- Codex Desktop for the built-in Browser workflow.

## Quick installation

### Install from GitHub Releases (recommended)

After the first Release is published:

1. Open [Releases](https://github.com/leebobo/codex-taskboard/releases) and download the archive for your system: `codex-taskboard-win32-<version>.zip` for Windows or `codex-taskboard-darwin-<version>.zip` for macOS.
2. Extract the archive and keep the inner `codex-taskboard` directory intact.
3. Follow OpenAI's official [local plugin installation guide](https://developers.openai.com/plugins/build/plugins#install-a-local-plugin-manually) to add that directory to a personal marketplace and install it from the Plugins Directory.
4. Restart ChatGPT Desktop and create a new Codex task so the plugin's Skill and hook are loaded.

> No downloadable Release exists yet. Do not obtain packages from unofficial sources.

### Build from source

Windows PowerShell:

```powershell
git clone https://github.com/leebobo/codex-taskboard.git
Set-Location codex-taskboard
npm ci
npm run package:win
```

macOS Terminal:

```bash
git clone https://github.com/leebobo/codex-taskboard.git
cd codex-taskboard
npm ci
npm run package:mac
```

The packaging command runs a production build automatically and writes the archive to `artifacts/`. Extract it and follow the local plugin installation steps above.

## Getting started

After installing the plugin and creating a new Codex task, ask Codex:

```text
Open Taskboard
```

The bundled Skill starts or reuses the local service and opens a one-time bootstrap link in Codex's built-in Browser. The service listens only on an operating-system-selected port on `127.0.0.1`.

On a surface without the built-in Browser, run this from the installed `codex-taskboard` directory on Windows:

```powershell
node .\dist\taskboard\cli.js open --system-browser --json
```

Use the corresponding path on macOS:

```bash
node ./dist/taskboard/cli.js open --system-browser --json
```

## Data and privacy

- Tasks, projects, audit history, and attachments remain on the local machine and do not depend on a remote Taskboard service.
- The default data directory is `%LOCALAPPDATA%\Codex Taskboard` on Windows and `~/Library/Application Support/Codex Taskboard` on macOS.
- Browser links contain only short-lived, single-use bootstrap tokens; the control credential never appears in a URL or diagnostic report.
- The service does not read private Codex databases, conversation text, or hidden state. It uses only the public session ID and working directory explicitly supplied by Codex.
- The service exits after 15 minutes without browser, event-stream, or CLI activity and restarts automatically on the next command.

Before replacing or copying SQLite data, stop Taskboard and preserve the complete data directory. Do not replace the database or delete `-wal` or `-shm` files while the service is running.

## Documentation and troubleshooting

- [Windows setup and commands](docs/setup-windows.md)
- [macOS setup and commands](docs/setup-macos.md)
- [Troubleshooting and data recovery](docs/troubleshooting.md)
- [Official OpenAI plugin installation guide](https://developers.openai.com/plugins/build/plugins#install-a-local-plugin-manually)

## Development and contribution

Install dependencies and run static checks:

```powershell
npm ci
npm run check
```

Run the complete release gate:

```powershell
npm run check:release
```

The release gate includes static checks, unit and integration tests, the production build, Playwright tests, the performance gate, and Windows/macOS packaging. Reproducible bug reports are welcome through GitHub Issues, along with focused, verified changes through Pull Requests.

## Optional MCP compatibility

`.mcp.json` retains the `codex_taskboard` stdio server for existing MCP tool and MCP Apps workflows. MCP is not required to open the browser application or use the CLI. The plugin contains no remote MCP URL, CDP control, or page injection.

## License

The plugin manifest declares the MIT License. A root `LICENSE` file still needs to be added before the repository's formal release.
