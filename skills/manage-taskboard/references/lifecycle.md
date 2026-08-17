# Task Lifecycle

Keep the durable lifecycle `todo -> in_progress -> in_review -> done`. Treat custom columns as visual placement only.

Before each versioned mutation, run `task list --project-id "<project-id>" --json`, select the exact task ID, and pass its returned `version` as `--expected-version`. Give every mutation a new stable `--idempotency-key`; reuse that key only to retry the identical operation.

Start a task before reporting execution progress. For a Git project, work in the returned worktree and branch. For a directory project, remain in its registered directory. Record progress, comments, session state, and attention requests explicitly; do not infer them from conversation history.

## Review Evidence

Create an absolute JSON file containing every group:

```json
{
  "completed": "Concrete summary of completed work",
  "filesChanged": ["path/to/file"],
  "verification": [
    { "command": "exact verification command", "result": "observed result" }
  ],
  "risks": ["Known risk, limitation, or explicit low-risk statement"],
  "acceptanceSteps": ["Reproducible user verification step"]
}
```

Include relevant failed checks in `verification`. Submit only complete evidence, then stop. The user reviews the evidence and moves the task to `done`; rejection returns it to `in_progress` with a non-empty reason.
