import type { BackupData } from "../src/index.js";

export function backupData(): BackupData {
  return {
    projects: [{ id: "project-1", name: "Demo", path: "D:/demo", type: "git", version: 1 }],
    columns: [
      { id: "todo", projectId: "project-1", name: "Todo", semanticType: "todo", order: 0, version: 1 },
      { id: "progress", projectId: "project-1", name: "In progress", semanticType: "in_progress", order: 1, version: 1 },
      { id: "review", projectId: "project-1", name: "In review", semanticType: "in_review", order: 2, version: 1 },
      { id: "done", projectId: "project-1", name: "Done", semanticType: "done", order: 3, version: 1 }
    ],
    tasks: [{
      id: "task-1",
      projectId: "project-1",
      columnId: "todo",
      visualColumnId: "todo",
      parentTaskId: null,
      sourceTaskId: null,
      title: "Add search",
      dependencies: [],
      blockedBy: [],
      version: 1
    }],
    comments: [{ id: "comment-1", taskId: "task-1", body: "Context", version: 1 }],
    attachments: [{
      id: "attachment-1",
      taskId: "task-1",
      name: "notes.txt",
      checksum: "",
      size: 5,
      version: 1
    }],
    sessions: [{ id: "association-1", taskId: "task-1", sessionId: "session-1", version: 1 }],
    executionResults: [{ id: "result-1", taskId: "task-1", sessionId: "session-1", version: 1 }],
    auditEvents: [{ id: "audit-1", entityType: "task", entityId: "task-1" }]
  };
}
