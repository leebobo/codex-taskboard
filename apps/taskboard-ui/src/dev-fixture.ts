import type { BoardTask, SearchResult, TaskDetailSnapshot, TaskboardApi, TaskboardSnapshot } from "./api/types.js";

export function developmentFixture(): TaskboardSnapshot {
  const base: Pick<BoardTask, "projectId" | "description" | "acceptanceCriteria" | "labels" | "assignee" | "dueDate" | "parentTaskId" | "sourceTaskId" | "dependencies" | "blockedBy" | "archived" | "deletedAt" | "createdAt" | "completedAt" | "version"> = { projectId: "demo", description: "", acceptanceCriteria: ["Review the board result"], labels: [], assignee: null, dueDate: null, parentTaskId: null, sourceTaskId: null, dependencies: [], blockedBy: [], archived: false, deletedAt: null, createdAt: "2026-08-14T00:00:00.000Z", completedAt: null, version: 1 };
  return {
    service: { status: "online", storagePath: "D:/Codex Taskboard/taskboard.sqlite3", version: "0.1.0" },
    projects: [
      { id: "demo", name: "codex-taskboard", path: "D:/codex/plugs/codex-taskboard", type: "git", unreadCount: 3 },
      { id: "notes", name: "research-notes", path: "D:/notes", type: "directory", unreadCount: 0 }
    ],
    selectedProjectId: "demo",
    columns: [
      { id: "demo:todo", projectId: "demo", name: "待处理", semanticType: "todo", order: 0, wipLimit: null },
      { id: "demo:in_progress", projectId: "demo", name: "进行中", semanticType: "in_progress", order: 1, wipLimit: 3 },
      { id: "demo:in_review", projectId: "demo", name: "待验收", semanticType: "in_review", order: 2, wipLimit: null },
      { id: "demo:done", projectId: "demo", name: "已完成", semanticType: "done", order: 3, wipLimit: null }
    ],
    tasks: [
      { ...base, id: "t1", key: "CODEX-21", title: "实现任务看板插件", lifecycleState: "in_progress", columnId: "demo:in_progress", visualColumnId: "demo:in_progress", priority: "high", executionMode: "worktree", branch: "codex/task-CODEX-21", worktreePath: "D:/worktrees/CODEX-21", sessionIds: ["session-a", "session-b"], sessionStates: ["active", "unknown"], unreadKinds: ["permission_required"], updatedAt: "2026-08-14T07:00:00.000Z" },
      { ...base, id: "t2", key: "CODEX-22", title: "验证增量备份与冲突副本", lifecycleState: "in_review", columnId: "demo:in_review", visualColumnId: "demo:in_review", priority: "medium", executionMode: "worktree", branch: "codex/task-CODEX-22", worktreePath: "D:/worktrees/CODEX-22", sessionIds: ["session-c"], sessionStates: ["waiting_input"], unreadKinds: ["review_requested"], updatedAt: "2026-08-14T07:30:00.000Z" },
      { ...base, id: "t3", key: "CODEX-23", title: "补齐 macOS 打包验证", lifecycleState: "todo", columnId: "demo:todo", visualColumnId: "demo:todo", priority: "medium", executionMode: "worktree", branch: null, worktreePath: null, sessionIds: [], unreadKinds: [], updatedAt: "2026-08-14T06:00:00.000Z" },
      { ...base, id: "t4", key: "CODEX-20", title: "完成领域状态机", lifecycleState: "done", columnId: "demo:done", visualColumnId: "demo:done", priority: "low", executionMode: "worktree", branch: "codex/task-CODEX-20", worktreePath: "D:/worktrees/CODEX-20", sessionIds: ["session-d"], sessionStates: ["complete"], unreadKinds: [], updatedAt: "2026-08-14T04:00:00.000Z", completedAt: "2026-08-14T04:00:00.000Z" }
    ],
    selectedTask: null
  };
}

export function developmentApi(initial = developmentFixture()): TaskboardApi {
  let state = structuredClone(initial);
  const purgeSelections = new Map<string, { taskIds: string[]; token: string }>();
  const clone = <T>(value: T): T => structuredClone(value);
  const snapshot = (selectedTask: TaskDetailSnapshot | null = null): TaskboardSnapshot => clone({ ...state, selectedTask });
  const task = (id: string) => {
    const found = state.tasks.find((item) => item.id === id);
    if (!found) throw new Error("TASK_NOT_FOUND");
    return found;
  };
  const check = (id: string, expectedVersion: number) => {
    const found = task(id);
    if (found.version !== expectedVersion) throw new Error("VERSION_CONFLICT");
    return found;
  };
  const replace = (next: BoardTask) => { state.tasks = state.tasks.map((item) => item.id === next.id ? next : item); };
  const update = (current: BoardTask, patch: Partial<BoardTask>) => {
    const next = { ...current, ...patch, updatedAt: new Date().toISOString(), version: current.version + 1 };
    replace(next);
    return next;
  };
  const refreshUnread = () => {
    state.projects = state.projects.map((project) => ({ ...project, unreadCount: state.tasks.filter((item) => item.projectId === project.id && !item.deletedAt).reduce((sum, item) => sum + item.unreadKinds.length, 0) }));
  };
  const detail = (taskId: string): TaskDetailSnapshot => {
    const current = task(taskId);
    const reviewEvidence = current.lifecycleState === "in_review" ? [{ id: "review-demo", completed: "功能已实现并完成本地验证", filesChanged: ["packages/mcp/src/service.ts", "apps/taskboard-ui/src/app/App.tsx"], verification: [{ command: "npm test", result: "passed" }], risks: ["暂无已知风险"], acceptanceSteps: ["检查任务看板交互"], createdAt: "2026-08-14T07:28:00.000Z" }] : [];
    return {
      taskId,
      sessions: current.sessionIds.map((sessionId, index) => ({ id: `${taskId}-${index}`, taskId, sessionId, cwd: current.worktreePath ?? "D:/codex/plugs", purpose: index === 0 ? "implementation" : "review", accessMode: index === 0 ? "writable" : "read_only", state: index === 0 ? "active" : "unknown", summary: index === 0 ? "已完成显式进度上报" : "最近报告已过期", lastReportedAt: index === 0 ? "2026-08-14T07:25:00.000Z" : "2026-08-13T07:25:00.000Z", active: true, version: 1 })),
      comments: [],
      executionResults: reviewEvidence,
      auditEvents: [{ id: `audit-${taskId}`, operation: "task.created", actor: "user", source: "mcp", previous: null, next: { key: current.key }, correlationId: `correlation-${taskId}`, timestamp: current.createdAt }],
      subtasks: state.tasks.filter((item) => item.parentTaskId === taskId),
      attachments: [],
      parent: current.parentTaskId ? state.tasks.find((item) => item.id === current.parentTaskId) ?? null : null,
      relatedTasks: [],
      git: current.branch ? { diff: { nameStatus: ["M\tapps/taskboard-ui/src/app/App.tsx"], stat: "1 file changed", patch: "" }, mergeCommand: `git merge ${current.branch}` } : null
    };
  };
  const toSearchResult = (item: BoardTask): SearchResult => ({ taskId: item.id, taskKey: item.key, projectId: item.projectId, title: item.title, projectName: state.projects.find((project) => project.id === item.projectId)?.name ?? "Unknown", excerpt: item.description || item.acceptanceCriteria.join(" "), lifecycleState: item.lifecycleState, priority: item.priority, labels: item.labels, assignee: item.assignee ?? null, sessionStates: item.sessionStates ?? (item.sessionIds.length ? ["active"] : []), dueDate: item.dueDate ?? null, unreadKinds: item.unreadKinds, blockedBy: item.blockedBy, archived: item.archived, visualColumnId: item.visualColumnId, columnName: state.columns.find((column) => column.id === item.visualColumnId)?.name, deletedAt: item.deletedAt });

  return {
    async snapshot(projectId) {
      if (projectId && projectId !== state.selectedProjectId) {
        state = { ...state, selectedProjectId: projectId, columns: initial.columns.filter((column) => column.projectId === projectId), tasks: initial.tasks.filter((item) => item.projectId === projectId), selectedTask: null };
      }
      return snapshot();
    },
    async detail(taskId) { return clone(detail(taskId)); },
    async search(query) { const value = query.toLocaleLowerCase(); return clone(state.tasks.filter((item) => JSON.stringify(item).toLocaleLowerCase().includes(value)).map(toSearchResult)); },
    async recycleBin() { return clone(state.tasks.filter((item) => item.deletedAt)); },
    async moveTask(input) {
      const current = check(input.taskId, input.expectedVersion);
      const target = state.columns.find((column) => column.id === input.targetColumnId);
      if (!target) throw new Error("INVALID_TRANSITION");
      if (target.semanticType === "in_review") throw new Error("REVIEW_EVIDENCE_INCOMPLETE");
      if (target.semanticType === "done") throw new Error("USER_ACCEPTANCE_REQUIRED");
      update(current, { columnId: target.id, visualColumnId: target.id, lifecycleState: target.semanticType === "custom" ? current.lifecycleState : target.semanticType });
      return snapshot();
    },
    async moveTasks(input) {
      for (const item of input.tasks) {
        const current = check(item.taskId, item.expectedVersion);
        const target = state.columns.find((column) => column.id === input.targetColumnId);
        if (!target || target.semanticType === "in_review" || target.semanticType === "done") throw new Error("INVALID_TRANSITION");
        update(current, { columnId: target.id, visualColumnId: target.id, lifecycleState: target.semanticType === "custom" ? current.lifecycleState : target.semanticType });
      }
      return snapshot();
    },
    async acceptReview(input) {
      const current = check(input.taskId, input.expectedVersion);
      if (input.confirmationToken !== `ACCEPT ${current.key}`) throw new Error("CONFIRMATION_TOKEN_INVALID");
      update(current, { lifecycleState: "done", columnId: `${current.projectId}:done`, visualColumnId: `${current.projectId}:done`, completedAt: new Date().toISOString(), unreadKinds: [] });
      refreshUnread(); return snapshot();
    },
    async rejectReview(input) {
      const current = check(input.taskId, input.expectedVersion);
      if (!input.reason.trim()) throw new Error("REJECTION_REASON_REQUIRED");
      update(current, { lifecycleState: "in_progress", columnId: `${current.projectId}:in_progress`, visualColumnId: `${current.projectId}:in_progress`, unreadKinds: [] });
      refreshUnread(); return snapshot();
    },
    async duplicateTask(input) {
      const source = task(input.taskId);
      const nextNumber = Math.max(...state.tasks.map((item) => Number(item.key.match(/-(\d+)$/)?.[1] ?? 0))) + 1;
      const created: BoardTask = { ...source, id: crypto.randomUUID(), key: `CODEX-${nextNumber}`, title: input.mode === "copy" ? `${source.title} (copy)` : `子任务：${source.title}`, lifecycleState: "todo", columnId: `${source.projectId}:todo`, visualColumnId: `${source.projectId}:todo`, parentTaskId: input.mode === "subtask" ? source.id : null, sourceTaskId: input.mode === "copy" ? source.id : null, branch: null, worktreePath: null, sessionIds: [], sessionStates: [], unreadKinds: [], completedAt: null, version: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      state.tasks.push(created); return snapshot();
    },
    async markRead(input) { for (const id of input.taskIds) { const current = task(id); update(current, { unreadKinds: [] }); } refreshUnread(); return snapshot(); },
    async archiveTasks(input) { for (const item of input.tasks) { const current = check(item.taskId, item.expectedVersion); update(current, { archived: input.archived ?? true }); } return snapshot(); },
    async exportBackup() { return { cancelled: true }; },
    async prepareImport() { return { cancelled: true }; },
    async confirmImport() { return { added: 0, skipped: 0, conflictCopies: 0, remappedRelationships: 0, attachmentFailures: [] }; },
    async softDelete(input) { const current = check(input.taskId, input.expectedVersion); update(current, { deletedAt: new Date().toISOString() }); return snapshot(); },
    async restoreTask(input) { const current = check(input.taskId, input.expectedVersion); update(current, { deletedAt: null }); return snapshot(); },
    async preparePurge(input) { const current = task(input.taskId); const selectionId = crypto.randomUUID(); const token = `DELETE ${current.key}`; purgeSelections.set(selectionId, { taskIds: [current.id], token }); return { selectionId, confirmationToken: token, impact: { summary: `永久删除 ${current.key}`, paths: [], branches: current.branch ? [current.branch] : [], worktrees: current.worktreePath ? [current.worktreePath] : [], taskCount: 1, irreversible: true } }; },
    async prepareEmptyRecycleBin() { const deleted = state.tasks.filter((item) => item.deletedAt); const selectionId = crypto.randomUUID(); const token = `DELETE ALL ${deleted.length}`; purgeSelections.set(selectionId, { taskIds: deleted.map((item) => item.id), token }); return { selectionId, confirmationToken: token, impact: { summary: `永久删除 ${deleted.length} 个任务`, paths: [], branches: deleted.flatMap((item) => item.branch ? [item.branch] : []), worktrees: deleted.flatMap((item) => item.worktreePath ? [item.worktreePath] : []), taskCount: deleted.length, irreversible: true } }; },
    async confirmPurge(input) { const selected = purgeSelections.get(input.selectionId); if (!selected || selected.token !== input.confirmationToken) throw new Error("PURGE_CONFIRMATION_INVALID"); state.tasks = state.tasks.filter((item) => !selected.taskIds.includes(item.id)); purgeSelections.delete(input.selectionId); return snapshot(); },
    async addAttachment() { return { cancelled: true }; },
    async createCustomColumn(input) {
      state.columns.push({ id: crypto.randomUUID(), projectId: input.projectId, name: input.name, semanticType: "custom", order: state.columns.length, hidden: false, colorToken: "neutral", wipLimit: null, version: 1 });
      return snapshot();
    },
    async updateColumn(input) {
      const current = state.columns.find((column) => column.id === input.columnId);
      if (!current || (current.version ?? 1) !== input.expectedVersion) throw new Error("VERSION_CONFLICT");
      Object.assign(current, input.name === undefined ? {} : { name: input.name }, input.hidden === undefined ? {} : { hidden: input.hidden }, input.wipLimit === undefined ? {} : { wipLimit: input.wipLimit }, { version: (current.version ?? 1) + 1 });
      return snapshot();
    },
    async reorderColumn(input) {
      const current = state.columns.find((column) => column.id === input.columnId);
      if (!current || (current.version ?? 1) !== input.expectedVersion) throw new Error("VERSION_CONFLICT");
      const columns = state.columns.filter((column) => column.id !== input.columnId);
      columns.splice(Math.min(input.targetPosition, columns.length), 0, current);
      state.columns = columns.map((column, order) => ({ ...column, order, version: (column.version ?? 1) + 1 }));
      return snapshot();
    },
    async bindProject(input) {
      const id = `bound-${state.projects.length + 1}`;
      state.projects.push({ id, name: input.displayName?.trim() || "bound-project", path: `D:/projects/${id}`, type: "git", unreadCount: 0 });
      state.columns.push(
        { id: `${id}:todo`, projectId: id, name: "待处理", semanticType: "todo", order: 0, wipLimit: null, version: 1 },
        { id: `${id}:in_progress`, projectId: id, name: "进行中", semanticType: "in_progress", order: 1, wipLimit: 3, version: 1 },
        { id: `${id}:in_review`, projectId: id, name: "待验收", semanticType: "in_review", order: 2, wipLimit: null, version: 1 },
        { id: `${id}:done`, projectId: id, name: "已完成", semanticType: "done", order: 3, wipLimit: null, version: 1 },
      );
      state.selectedProjectId = id;
      return snapshot();
    },
    async createTask(input) {
      const project = state.projects.find((item) => item.id === input.projectId);
      if (!project) throw new Error("PROJECT_BINDING_REQUIRED");
      const nextNumber = Math.max(0, ...state.tasks.map((item) => Number(item.key.match(/-(\d+)$/)?.[1] ?? 0))) + 1;
      const now = new Date().toISOString();
      const created: BoardTask = {
        id: crypto.randomUUID(), key: `${project.name.toUpperCase().replace(/[^A-Z0-9]+/g, "-")}-${nextNumber}`, projectId: project.id,
        columnId: `${project.id}:todo`, visualColumnId: `${project.id}:todo`, title: input.title.trim(), description: input.description,
        acceptanceCriteria: input.acceptanceCriteria, lifecycleState: "todo", priority: input.priority, labels: input.labels ?? [], assignee: null,
        dueDate: input.dueDate ?? null, executionMode: input.executionMode, branch: null, worktreePath: null, sessionIds: [], sessionStates: [],
        unreadKinds: [], archived: false, deletedAt: null, parentTaskId: input.parentTaskId ?? null, sourceTaskId: input.sourceTaskId ?? null,
        dependencies: [], blockedBy: [], createdAt: now, updatedAt: now, completedAt: null, version: 1,
      };
      state.tasks.push(created);
      state.selectedProjectId = project.id;
      return snapshot();
    },
    async updateTask(input) {
      const current = check(input.taskId, input.expectedVersion);
      update(current, input.patch);
      return snapshot();
    }
  };
}
