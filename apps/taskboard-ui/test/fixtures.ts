import type { TaskboardSnapshot } from "../src/api/types.js";

export function fixtureState(): TaskboardSnapshot {
  return {
    service: { status: "online", storagePath: "D:/data/taskboard.sqlite3", version: "0.1.0" },
    projects: [{ id: "p1", name: "demo-project", path: "D:/demo", type: "git", unreadCount: 2 }],
    selectedProjectId: "p1",
    columns: [
      { id: "p1:todo", projectId: "p1", name: "待处理", semanticType: "todo", order: 0, wipLimit: null },
      { id: "p1:in_progress", projectId: "p1", name: "进行中", semanticType: "in_progress", order: 1, wipLimit: 3 },
      { id: "p1:in_review", projectId: "p1", name: "待验收", semanticType: "in_review", order: 2, wipLimit: null },
      { id: "p1:done", projectId: "p1", name: "已完成", semanticType: "done", order: 3, wipLimit: null }
    ],
    tasks: [
      {
        id: "t1", key: "DEMO-1", projectId: "p1", columnId: "p1:in_progress", visualColumnId: "p1:in_progress",
        title: "实现全局搜索", description: "搜索显式会话摘要", acceptanceCriteria: ["键盘路径可用"],
        lifecycleState: "in_progress", priority: "high", labels: ["frontend"], assignee: null, dueDate: null,
        executionMode: "worktree", branch: "codex/task-DEMO-1", worktreePath: "D:/worktrees/DEMO-1",
        sessionIds: ["session-1", "session-2"], sessionStates: ["active", "unknown"], unreadKinds: ["permission_required"], archived: false,
        deletedAt: null, parentTaskId: null, sourceTaskId: null, dependencies: [], blockedBy: [],
        createdAt: "2026-08-14T00:00:00.000Z", updatedAt: "2026-08-14T01:00:00.000Z", completedAt: null, version: 2
      },
      {
        id: "t2", key: "DEMO-2", projectId: "p1", columnId: "p1:in_review", visualColumnId: "p1:in_review",
        title: "完善备份合并", description: "冲突保留副本", acceptanceCriteria: ["原子导入"], lifecycleState: "in_review",
        priority: "medium", labels: ["storage"], assignee: null, dueDate: null, executionMode: "worktree",
        branch: "codex/task-DEMO-2", worktreePath: "D:/worktrees/DEMO-2", sessionIds: ["session-3"], sessionStates: ["waiting_input"],
        unreadKinds: ["review_requested"], archived: false, deletedAt: null, parentTaskId: null, sourceTaskId: null,
        dependencies: [], blockedBy: [], createdAt: "2026-08-14T00:00:00.000Z", updatedAt: "2026-08-14T02:00:00.000Z",
        completedAt: null, version: 4
      }
    ],
    selectedTask: {
      taskId: "t1",
      sessions: [
        { id: "a1", taskId: "t1", sessionId: "session-1", cwd: "D:/worktrees/DEMO-1", purpose: "implementation", accessMode: "writable", state: "active", summary: "搜索索引已完成", lastReportedAt: "2026-08-14T01:00:00.000Z", active: true, version: 2 },
        { id: "a2", taskId: "t1", sessionId: "session-2", cwd: "D:/worktrees/DEMO-1", purpose: "review", accessMode: "read_only", state: "unknown", summary: "状态超过阈值未更新", lastReportedAt: "2026-08-13T01:00:00.000Z", active: true, version: 1 }
      ],
      comments: [], executionResults: [], auditEvents: [], subtasks: []
    }
  };
}
