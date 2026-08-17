import type { SessionAssociation } from "../../../domain/src/index.js";
import { DomainError } from "../../../domain/src/index.js";
import type { DatabaseHandle } from "../database.js";
import { IdempotencyStore } from "../idempotency.js";
import { refreshTaskSearch } from "../search-index.js";

export interface UpsertSessionInput {
  id: string;
  taskId: string;
  sessionId: string;
  cwd: string;
  purpose: SessionAssociation["purpose"];
  accessMode: SessionAssociation["accessMode"];
  state: SessionAssociation["state"];
  summary: string;
  active: boolean;
}

export interface LockResult {
  acquired: true;
  worktreeKey: string;
  sessionId: string;
}

export class SessionRepository {
  private readonly idempotency: IdempotencyStore;

  constructor(private readonly database: DatabaseHandle) {
    this.idempotency = new IdempotencyStore(database);
  }

  upsert(input: UpsertSessionInput, idempotencyKey: string): SessionAssociation {
    return this.idempotency.getOrCreate(idempotencyKey, "upsert-session", () => {
      const now = new Date().toISOString();
      this.database.db.prepare(`
        INSERT INTO session_associations(
          id, task_id, session_id, cwd, purpose, access_mode, state, summary, last_reported_at, active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(task_id, session_id) DO UPDATE SET
          cwd = excluded.cwd,
          purpose = excluded.purpose,
          access_mode = excluded.access_mode,
          state = excluded.state,
          summary = excluded.summary,
          last_reported_at = excluded.last_reported_at,
          active = excluded.active,
          version = session_associations.version + 1
      `).run(
        input.id,
        input.taskId,
        input.sessionId,
        input.cwd,
        input.purpose,
        input.accessMode,
        input.state,
        input.summary,
        now,
        input.active ? 1 : 0
      );
      refreshTaskSearch(this.database, input.taskId);
      const row = this.database.db.prepare(
        "SELECT * FROM session_associations WHERE task_id = ? AND session_id = ?"
      ).get(input.taskId, input.sessionId) as Record<string, unknown>;
      return {
        id: String(row.id),
        taskId: String(row.task_id),
        sessionId: String(row.session_id),
        cwd: String(row.cwd),
        purpose: row.purpose as SessionAssociation["purpose"],
        accessMode: row.access_mode as SessionAssociation["accessMode"],
        state: row.state as SessionAssociation["state"],
        summary: String(row.summary),
        lastReportedAt: String(row.last_reported_at),
        active: Boolean(row.active),
        version: Number(row.version)
      };
    });
  }

  get(taskId: string, sessionId: string): SessionAssociation | undefined {
    const row = this.database.db.prepare(
      "SELECT * FROM session_associations WHERE task_id = ? AND session_id = ?"
    ).get(taskId, sessionId) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      id: String(row.id),
      taskId: String(row.task_id),
      sessionId: String(row.session_id),
      cwd: String(row.cwd),
      purpose: row.purpose as SessionAssociation["purpose"],
      accessMode: row.access_mode as SessionAssociation["accessMode"],
      state: row.state as SessionAssociation["state"],
      summary: String(row.summary),
      lastReportedAt: String(row.last_reported_at),
      active: Boolean(row.active),
      version: Number(row.version)
    };
  }

  listByTask(taskId: string): SessionAssociation[] {
    return (this.database.db.prepare(
      "SELECT * FROM session_associations WHERE task_id = ? ORDER BY last_reported_at DESC, id"
    ).all(taskId) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id), taskId: String(row.task_id), sessionId: String(row.session_id), cwd: String(row.cwd),
      purpose: row.purpose as SessionAssociation["purpose"], accessMode: row.access_mode as SessionAssociation["accessMode"],
      state: row.state as SessionAssociation["state"], summary: String(row.summary), lastReportedAt: String(row.last_reported_at),
      active: Boolean(row.active), version: Number(row.version)
    }));
  }

  listByProject(projectId: string): SessionAssociation[] {
    return (this.database.db.prepare(`
      SELECT s.* FROM session_associations s
      JOIN tasks t ON t.id = s.task_id
      WHERE t.project_id = ? AND t.deleted_at IS NULL
      ORDER BY s.last_reported_at DESC, s.id
    `).all(projectId) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id), taskId: String(row.task_id), sessionId: String(row.session_id), cwd: String(row.cwd),
      purpose: row.purpose as SessionAssociation["purpose"], accessMode: row.access_mode as SessionAssociation["accessMode"],
      state: row.state as SessionAssociation["state"], summary: String(row.summary), lastReportedAt: String(row.last_reported_at),
      active: Boolean(row.active), version: Number(row.version)
    }));
  }

  statesByTaskIds(taskIds: string[]): Map<string, string[]> {
    const result = new Map<string, string[]>();
    for (const session of this.listByTaskIds(taskIds)) {
      const states = result.get(session.taskId) ?? [];
      states.push(session.state);
      result.set(session.taskId, states);
    }
    return result;
  }

  listByTaskIds(taskIds: string[]): SessionAssociation[] {
    if (taskIds.length === 0) return [];
    const placeholders = taskIds.map(() => "?").join(",");
    return (this.database.db.prepare(
      `SELECT * FROM session_associations WHERE task_id IN (${placeholders}) ORDER BY last_reported_at DESC, id`
    ).all(...taskIds) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id), taskId: String(row.task_id), sessionId: String(row.session_id), cwd: String(row.cwd),
      purpose: row.purpose as SessionAssociation["purpose"], accessMode: row.access_mode as SessionAssociation["accessMode"],
      state: row.state as SessionAssociation["state"], summary: String(row.summary), lastReportedAt: String(row.last_reported_at),
      active: Boolean(row.active), version: Number(row.version)
    }));
  }

  acquireWriteLock(worktreeKey: string, sessionId: string): LockResult {
    const existing = this.database.db.prepare(
      "SELECT session_id FROM worktree_locks WHERE worktree_key = ?"
    ).get(worktreeKey) as { session_id: string } | undefined;
    if (existing && existing.session_id !== sessionId) {
      throw new DomainError(
        "WORKTREE_WRITE_LOCKED",
        "This worktree already has a writable Codex session.",
        { worktreeKey, ownerSessionId: existing.session_id }
      );
    }
    const now = new Date().toISOString();
    this.database.db.prepare(`
      INSERT INTO worktree_locks(worktree_key, session_id, acquired_at, heartbeat_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(worktree_key) DO UPDATE SET heartbeat_at = excluded.heartbeat_at
    `).run(worktreeKey, sessionId, now, now);
    return { acquired: true, worktreeKey, sessionId };
  }

  releaseWriteLock(worktreeKey: string, sessionId: string): boolean {
    const result = this.database.db.prepare(
      "DELETE FROM worktree_locks WHERE worktree_key = ? AND session_id = ?"
    ).run(worktreeKey, sessionId);
    return Number(result.changes) === 1;
  }
}
