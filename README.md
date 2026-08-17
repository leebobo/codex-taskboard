# Codex Taskboard

简体中文 | [English](README.en.md)

Codex Taskboard 是一款面向 Codex Desktop 的离线看板工具，用于在本地统一管理项目、任务、Git worktree 和 Codex 会话进度，支持 Windows 与 macOS。

## 项目状态

> [!IMPORTANT]
> `v0.1.0` 是 Codex Taskboard 的首个开源版本。普通用户可从 [Releases](https://github.com/leebobo/codex-taskboard/releases/tag/v0.1.0) 下载 Windows 或 macOS 安装包，也可按下方步骤从源码构建。

## 主要功能

- 通过看板创建、排序、筛选和跟踪任务，支持自定义工作流列。
- 同时管理 Git 项目和普通文件夹；普通文件夹不会被自动初始化为 Git 仓库。
- 为任务创建独立 Git worktree，并在执行前检查分支、路径和工作区状态。
- 将任务与明确提供的 Codex 会话 ID 和工作目录关联，不读取 Codex 的私有数据库、对话记录或隐藏状态。
- 提供全局搜索、附件、评论、审计记录、回收站和未读状态。
- 通过带校验和的 ZIP 完成本地数据导出与增量导入，并保留冲突副本。
- 默认使用本地浏览器应用；可选的 stdio MCP 服务用于兼容已有工作流。

## 系统要求

- Node.js 22 或更高版本，可通过 `node --version` 检查。
- Windows 10/11，或当前仍受支持的 macOS 版本。
- 使用 Git 项目和 worktree 功能时需要 Git；普通文件夹不需要 Git。
- 使用内置 Browser 工作流时需要 Codex Desktop。

## 快速安装

### 从 GitHub Releases 安装（推荐）

安装 `v0.1.0`：

1. 在 [`v0.1.0` Release](https://github.com/leebobo/codex-taskboard/releases/tag/v0.1.0) 下载与系统对应的文件：Windows 使用 `codex-taskboard-win32-0.1.0.zip`，macOS 使用 `codex-taskboard-darwin-0.1.0.zip`。
2. 解压文件，并保持压缩包内的 `codex-taskboard` 目录结构不变。
3. 按照 OpenAI 官方的[本地插件安装说明](https://developers.openai.com/plugins/build/plugins#install-a-local-plugin-manually)，将该目录加入个人 marketplace，并在 Plugins Directory 中安装。
4. 重启 ChatGPT Desktop，然后创建一个新的 Codex 任务，让插件的 Skill 和 hook 生效。

> 请只从本仓库的 GitHub Releases 下载安装包，并使用 Release Notes 中的 SHA-256 校验值核对文件。

### 从源码构建

Windows PowerShell：

```powershell
git clone https://github.com/leebobo/codex-taskboard.git
Set-Location codex-taskboard
npm ci
npm run package:win
```

macOS Terminal：

```bash
git clone https://github.com/leebobo/codex-taskboard.git
cd codex-taskboard
npm ci
npm run package:mac
```

打包命令会自动执行生产构建，生成的压缩包位于 `artifacts/`。解压后，按照上面的本地插件安装步骤进行安装。

## 开始使用

安装插件并创建新的 Codex 任务后，直接对 Codex 说：

```text
打开 Taskboard
```

插件自带的 Skill 会启动或复用本地服务，并在 Codex 内置 Browser 中打开一次性引导链接。服务只监听 `127.0.0.1` 上由操作系统分配的端口。

如果当前界面没有内置 Browser，可在已安装的 `codex-taskboard` 目录运行：

```powershell
node .\dist\taskboard\cli.js open --system-browser --json
```

macOS 使用对应路径：

```bash
node ./dist/taskboard/cli.js open --system-browser --json
```

## 数据与隐私

- 任务、项目、审计记录和附件均保存在本机，不依赖远程 Taskboard 服务。
- Windows 默认数据目录为 `%LOCALAPPDATA%\Codex Taskboard`；macOS 默认为 `~/Library/Application Support/Codex Taskboard`。
- 浏览器链接只包含短期、一次性的引导令牌；控制凭据不会出现在 URL 或诊断报告中。
- 服务不会读取 Codex 私有数据库、对话文本或隐藏状态，只使用 Codex 明确提供的公开会话 ID 和工作目录。
- 服务连续 15 分钟没有浏览器、事件流或 CLI 活动时会自动退出，下次运行命令时自动重启。

替换或复制 SQLite 数据前，请先停止 Taskboard，并保留完整数据目录。不要在服务运行时替换数据库文件或删除 `-wal`、`-shm` 文件。

## 文档与排障

- [Windows 安装与命令](docs/setup-windows.md)
- [macOS 安装与命令](docs/setup-macos.md)
- [故障排查与数据恢复](docs/troubleshooting.md)
- [OpenAI 官方插件安装文档](https://developers.openai.com/plugins/build/plugins#install-a-local-plugin-manually)

## 开发与贡献

安装依赖并执行静态检查：

```powershell
npm ci
npm run check
```

完整发布检查：

```powershell
npm run check:release
```

发布检查包括静态检查、单元与集成测试、生产构建、Playwright 测试、性能门禁以及 Windows/macOS 打包。欢迎通过 GitHub Issue 报告可复现的问题，并通过 Pull Request 提交范围明确且经过验证的修改。

## 可选 MCP 兼容

`.mcp.json` 保留了 `codex_taskboard` stdio 服务，用于兼容已有 MCP 工具和 MCP Apps 工作流。打开浏览器应用或使用 CLI 不依赖 MCP；插件不包含远程 MCP URL、CDP 控制或页面注入。

## 许可证

本项目依据 [MIT License](LICENSE) 开源。
