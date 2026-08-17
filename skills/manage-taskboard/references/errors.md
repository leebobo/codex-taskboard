# Error Recovery

Read the CLI failure envelope from stdout and diagnostics from stderr. Preserve the reported code and details.

- `PROJECT_BINDING_REQUIRED`: ask the user to confirm the exact project directory, then run `project bind` once.
- `VERSION_CONFLICT`: run `task list` again, select the exact task ID, reconcile with the returned latest task, and retry the still-valid mutation with a new idempotency key.
- `WORKTREE_WRITE_LOCKED`: remain read-only or ask which session retains write access. Never force-release the lock.
- `WORKTREE_PERMISSION_DENIED`: the running Taskboard service cannot write the returned worktree destination. Do not elevate only `task start`; stop the runtime and relaunch a cold `open` with sandbox permission for that worktree base, verify the replacement PID and port, then retry with a new idempotency key.
- `GIT_PREFLIGHT_FAILED`: report the failing Git check and leave branches, worktrees, and files untouched.
- `GIT_BRANCH_COLLISION`: report the returned branch and destination details. Never delete or reuse the existing branch automatically; ask the user how to resolve the collision or choose an explicit execution mode.
- `REVIEW_EVIDENCE_INCOMPLETE`: complete every group in `lifecycle.md`; never submit placeholders.
- `TASK_NOT_FOUND`: verify the ID with `task get`, `task list`, or ask the user to select the task.
- `CLI_USAGE`: correct the command flags from the recipes in `SKILL.md`; do not retry unchanged.
- `CLI_INPUT_INVALID`: fix the absolute review JSON file and validate all five evidence groups.
- Runtime or connection failure: run `status --json`, then `diagnose --json`. Use `stop --json` only when recovery requires restarting the local runtime; do not perform task or worktree cleanup.

Never read Codex private databases, transcripts, or hidden conversation state. Recover only from Taskboard CLI results and the exact public SessionStart values.
