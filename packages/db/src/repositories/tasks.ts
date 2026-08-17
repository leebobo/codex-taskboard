import type { Priority, Task } from "../../../domain/src/index.js";
import { DomainError } from "../../../domain/src/index.js";
import type { DatabaseHandle } from "../database.js";
import { IdempotencyStore } from "../idempotency.js";
import { refreshTaskSearch } from "../search-index.js";

export interface CreateTaskInput {
  id: string;
  key: string;
  projectId: string;
  title: string;
  description: string;
  acceptanceCriteria: string[];
  priority?: Priority;
  labels?: string[];
  dueDate?: string | null;
  executionMode?: Task["executionMode"];
  columnId?: string;
  parentTaskId?: string | null;
  sourceTaskId?: string | null;
}

export type TaskPatch = Partial<Pick<Task,
  "title" | "description" | "acceptanceCriteria" | "priority" | "labels" | "assignee" |
  "dueDate" | "lifecycleState" | "columnId" | "visualColumnId" | "archived" | "deletedAt" |
  "completedAt" | "branch" | "worktreePath" | "unreadKinds" | "order"
>>;

function jsonArray(value: unknown): string[] {
  return JSON.parse(String(value)) as string[];
}

function rowToTask(row: Record<string, unknown>, sessionIds: string[] = []): Task {
  return {
    id: String(row.id),
    key: String(row.task_key),
    projectId: String(row.project_id),
    columnId: String(row.column_id),
    visualColumnId: String(row.visual_column_id),
    order: Number(row.task_position ?? 0),
    parentTaskId: row.parent_task_id === null ? null : String(row.parent_task_id),
    sourceTaskId: row.source_task_id === null ? null : String(row.source_task_id),
    title: String(row.title),
    description: String(row.description),
    acceptanceCriteria: jsonArray(row.acceptance_criteria_json),
    lifecycleState: row.lifecycle_state as Task["lifecycleState"],
    priority: row.priority as Priority,
    labels: jsonArray(row.labels_json),
    assignee: row.assignee === null ? null : String(row.assignee),
    dueDate: row.due_date === null ? null : String(row.due_date),
    dependencies: jsonArray(row.dependencies_json),
    blockedBy: jsonArray(row.blocked_by_json),
    executionMode: row.execution_mode as Task["executionMode"],
    branch: row.branch === null ? null : String(row.branch),
    worktreePath: row.worktree_path === null ? null : String(row.worktree_path),
    sessionIds,
    unreadKinds: jsonArray(row.unread_kinds_json) as Task["unreadKinds"],
    archived: Boolean(row.archived),
    deletedAt: row.deleted_at === null ? null : String(row.deleted_at),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    completedAt: row.completed_at === null ? null : String(row.completed_at),
    version: Number(row.version)
  };
}

export class TaskRepository {
  private readonly idempotency: IdempotencyStore;

  constructor(private readonly database: DatabaseHandle) {
    this.idempotency = new IdempotencyStore(database);
  }

  create(input: CreateTaskInput, idempotencyKey: string): Task {
    return this.idempotency.getOrCreate(idempotencyKey, "create-task", () => {
      const columnId = input.columnId ?? `${input.projectId}:todo`;
      const now = new Date().toISOString();
      const position = Number((this.database.db.prepare(
        "SELECT COALESCE(MAX(task_position), -1) + 1 AS next_position FROM tasks WHERE visual_column_id = ?"
      ).get(columnId) as { next_position: number }).next_position);
      this.database.db.prepare(`
        INSERT INTO tasks(
          id, task_key, project_id, column_id, visual_column_id, parent_task_id, source_task_id,
          title, description, acceptance_criteria_json, lifecycle_state, priority, labels_json, due_date,
          execution_mode, task_position, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'todo', ?, ?, ?, ?, ?, ?, ?)
      `).run(
        input.id,
        input.key,
        input.projectId,
        columnId,
        columnId,
        input.parentTaskId ?? null,
        input.sourceTaskId ?? null,
        input.title,
        input.description,
        JSON.stringify(input.acceptanceCriteria),
        input.priority ?? "medium",
        JSON.stringify(input.labels ?? []),
        input.dueDate ?? null,
        input.executionMode ?? "worktree",
        position,
        now,
        now
      );
      refreshTaskSearch(this.database, input.id);
      return this.get(input.id)!;
    });
  }

  get(id: string): Task | undefined {
    const row = this.database.db.prepare("SELECT * FROM tasks WHERE id = ?").get(id);
    if (!row) return undefined;
    const sessionIds = this.database.db.prepare(
      "SELECT session_id FROM session_associations WHERE task_id = ? ORDER BY last_reported_at"
    ).all(id).map((item) => String((item as { session_id: string }).session_id));
    return rowToTask(row as Record<string, unknown>, sessionIds);
  }

  listByProject(projectId: string): Task[] {
    const sessions = new Map<string, string[]>();
    for (const row of this.database.db.prepare(
      "SELECT task_id, session_id FROM session_associations WHERE task_id IN (SELECT id FROM tasks WHERE project_id = ?) ORDER BY last_reported_at"
    ).all(projectId) as Array<{ task_id: string; session_id: string }>) {
      const values = sessions.get(row.task_id) ?? [];
      values.push(row.session_id);
      sessions.set(row.task_id, values);
    }
    return this.database.db.prepare(
      "SELECT * FROM tasks WHERE project_id = ? ORDER BY task_position, created_at, id"
      ).all(projectId).map((row) => rowToTask(row as Record<string, unknown>, sessions.get(String((row as Record<string, unknown>).id)) ?? []));
  }

  listDeleted(): Task[] {
    return this.database.db.prepare(
      "SELECT * FROM tasks WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id"
    ).all().map((row) => rowToTask(row as Record<string, unknown>));
  }

  unreadCountsByProject(): Map<string, number> {
    const rows = this.database.db.prepare(`
      SELECT project_id, SUM(json_array_length(unread_kinds_json)) AS unread_count
      FROM tasks
      WHERE deleted_at IS NULL
      GROUP BY project_id
    `).all() as Array<{ project_id: string; unread_count: number }>;
    return new Map(rows.map((row) => [row.project_id, Number(row.unread_count)]));
  }

  nextTaskNumber(projectId: string): number {
    const keys = this.database.db.prepare("SELECT task_key FROM tasks WHERE project_id = ?").all(projectId) as Array<{ task_key: string }>;
    return keys.reduce((largest, row) => {
      const match = row.task_key.match(/-(\d+)$/);
      return match ? Math.max(largest, Number(match[1])) : largest;
    }, 0) + 1;
  }

  update(id: string, expectedVersion: number, patch: TaskPatch): Task {
    const current = this.get(id);
    if (!current) throw new Error("TASK_NOT_FOUND");
    if (current.version !== expectedVersion) {
      throw new DomainError("VERSION_CONFLICT", "Task version is stale.", { latest: current });
    }
    const next = { ...current, ...patch, version: current.version + 1, updatedAt: new Date().toISOString() };
    const result = this.database.db.prepare(`
      UPDATE tasks SET
        column_id = ?, visual_column_id = ?, title = ?, description = ?, acceptance_criteria_json = ?,
        lifecycle_state = ?, priority = ?, labels_json = ?, assignee = ?, due_date = ?, branch = ?,
        worktree_path = ?, unread_kinds_json = ?, archived = ?, deleted_at = ?, completed_at = ?, task_position = ?,
        updated_at = ?, version = ?
      WHERE id = ? AND version = ?
    `).run(
      next.columnId,
      next.visualColumnId,
      next.title,
      next.description,
      JSON.stringify(next.acceptanceCriteria),
      next.lifecycleState,
      next.priority,
      JSON.stringify(next.labels),
      next.assignee ?? null,
      next.dueDate ?? null,
      next.branch ?? null,
      next.worktreePath ?? null,
      JSON.stringify(next.unreadKinds),
      next.archived ? 1 : 0,
      next.deletedAt,
      next.completedAt,
      next.order ?? 0,
      next.updatedAt,
      next.version,
      id,
      expectedVersion
    );
    if (Number(result.changes) !== 1) {
      throw new DomainError("VERSION_CONFLICT", "Task changed during update.", { latest: this.get(id) });
    }
    refreshTaskSearch(this.database, id);
    return this.get(id)!;
  }

  move(id: string, expectedVersion: number, targetColumnId: string, targetPosition: number, lifecycleState = this.get(id)?.lifecycleState): Task {
    const current = this.get(id);
    if (!current) throw new Error("TASK_NOT_FOUND");
    if (current.version !== expectedVersion) throw new DomainError("VERSION_CONFLICT", "Task version is stale.", { latest: current });
    this.database.transaction(() => {
      const list = (columnId: string) => (this.database.db.prepare(
        "SELECT id FROM tasks WHERE visual_column_id = ? AND id <> ? ORDER BY task_position, created_at, id"
      ).all(columnId, id) as Array<{ id: string }>).map((row) => row.id);
      const sourceIds = current.visualColumnId === targetColumnId ? [] : list(current.visualColumnId);
      const targetIds = list(targetColumnId);
      const position = Math.min(Math.max(0, targetPosition), targetIds.length);
      targetIds.splice(position, 0, id);
      const updatePosition = this.database.db.prepare("UPDATE tasks SET task_position = ? WHERE id = ?");
      sourceIds.forEach((taskId, index) => updatePosition.run(index, taskId));
      targetIds.forEach((taskId, index) => { if (taskId !== id) updatePosition.run(index, taskId); });
      const result = this.database.db.prepare(
        "UPDATE tasks SET column_id = ?, visual_column_id = ?, lifecycle_state = ?, task_position = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ?"
      ).run(targetColumnId, targetColumnId, lifecycleState ?? current.lifecycleState, position, new Date().toISOString(), id, expectedVersion);
      if (Number(result.changes) !== 1) throw new DomainError("VERSION_CONFLICT", "Task changed during move.", { latest: this.get(id) });
    });
    return this.get(id)!;
  }

  search(query: string): Task[] {
    const tokens = query.match(/[\p{L}\p{N}_-]+/gu) ?? [];
    if (tokens.length === 0) return [];
    const safeQuery = tokens.map((token) => `"${token.replaceAll('"', '""')}"`).join(" AND ");
    const rows = this.database.db.prepare(`
      SELECT t.* FROM task_search s
      JOIN tasks t ON t.id = s.task_id
      WHERE task_search MATCH ? AND t.deleted_at IS NULL
      ORDER BY bm25(task_search), t.updated_at DESC
      LIMIT 200
    `).all(safeQuery);
    return rows.map((row) => rowToTask(row as Record<string, unknown>));
  }
}
