---
name: manage-taskboard
description: Use when the user explicitly asks to create, open, start, update, review, copy, or create a subtask in the local Codex Taskboard.
---

# Manage Taskboard

Use the Taskboard CLI for explicit task-management requests. MCP remains optional compatibility and is not required for this workflow.

Resolve `scripts/taskboard.mjs` from the directory containing this loaded `SKILL.md`. Invoke that absolute wrapper path with `node`, append `--json`, and parse stdout as `{ "ok": true, "data": ... }` or `{ "ok": false, "error": ... }`. Treat a nonzero exit code as failure and report stderr diagnostics.

Pass the exact `session_id` and `cwd` from Taskboard SessionStart as `--session-id` and `--cwd`. Never infer or replace them.

## Commands

Use `node "<absolute-wrapper>" open --json`. Open the returned `data.url` with the built-in Browser when available; otherwise give the URL to the user. Add `--system-browser` only when the user requests the system browser.

After the user confirms the directory, bind it:

```text
node "<absolute-wrapper>" project bind --project-path "<confirmed-path>" --session-id "<session_id>" --cwd "<cwd>" --idempotency-key "<unique-key>" --json
```

To find a task linked to this session, list projects, select the project containing the exact `cwd`, then list its tasks. Select only a task whose `sessionIds` contains the exact `session_id`; ask the user if none or more than one matches:

```text
node "<absolute-wrapper>" project list --json
node "<absolute-wrapper>" task list --project-id "<project-id>" --json
```

Create a task only on explicit request. Repeat `--acceptance-criterion` for each criterion. Add `--parent-task-id` for a subtask or `--source-task-id` for a copy:

```text
node "<absolute-wrapper>" task create --session-id "<session_id>" --cwd "<cwd>" --title "<title>" --description "<description>" --acceptance-criterion "<criterion>" --priority medium --idempotency-key "<unique-key>" --json
```

Before each versioned mutation, rerun `task list` for the task's project, select the exact task ID, and use that task's returned `version` unchanged:

For a Git task in `worktree` mode, inspect the selected project's `worktreeBasePath` from `project list` or `project get` before `task start`. The Taskboard service process creates the worktree; `task start` is only an HTTP client, so elevating that client does not grant the already-running service permission. If the base is outside the current Codex writable roots, do not attempt `task start`. Stop the current Taskboard runtime with `node "<absolute-wrapper>" stop --json` if it was not launched with access to that base, then request sandbox permission for the exact cold `open` command and the worktree base. Run `node "<absolute-wrapper>" open --json` under that permission. Require `data.status` to be `started`, then run `status --json` and verify the replacement runtime has the same PID and port returned by `open`; a `reused` result is not a permission relaunch. Only then run `task start`. After start succeeds, use the returned session `cwd` and ensure that exact worktree is writable before editing.

```text
node "<absolute-wrapper>" task list --project-id "<project-id>" --json
node "<absolute-wrapper>" task start --task-id "<task-id>" --session-id "<session_id>" --cwd "<cwd>" --expected-version <version> --idempotency-key "<unique-key>" --json
node "<absolute-wrapper>" task progress --task-id "<task-id>" --session-id "<session_id>" --cwd "<cwd>" --expected-version <version> --summary "<summary>" --state active --idempotency-key "<unique-key>" --json
node "<absolute-wrapper>" session update --task-id "<task-id>" --session-id "<session_id>" --cwd "<cwd>" --expected-version <version> --purpose implementation --state active --summary "<summary>" --idempotency-key "<unique-key>" --json
node "<absolute-wrapper>" attention request --task-id "<task-id>" --session-id "<session_id>" --cwd "<cwd>" --expected-version <version> --kind input_required --message "<message>" --idempotency-key "<unique-key>" --json
```

Add an explicit comment with:

```text
node "<absolute-wrapper>" task comment --task-id "<task-id>" --session-id "<session_id>" --cwd "<cwd>" --body "<comment>" --idempotency-key "<unique-key>" --json
```

For review, write all five evidence groups from [lifecycle.md](references/lifecycle.md) to an absolute JSON file, rerun `task list`, select the exact task ID and version, then run:

```text
node "<absolute-wrapper>" review submit --task-id "<task-id>" --session-id "<session_id>" --cwd "<cwd>" --expected-version <version> --input "<absolute-evidence-json>" --idempotency-key "<unique-key>" --json
```

Stop after review submission. The user alone accepts or rejects review, merges, archives, cleans up worktrees, imports backups, and permanently deletes data in the board. Never create a task at session start or accept review automatically.

Follow [lifecycle.md](references/lifecycle.md) for lifecycle evidence and [errors.md](references/errors.md) for recovery.
