import type { ExecutionResult } from "../../../domain/src/index.js";
import type { DatabaseHandle } from "../database.js";
import { IdempotencyStore } from "../idempotency.js";
import { refreshTaskSearch } from "../search-index.js";

export class ExecutionResultRepository {
  private readonly idempotency: IdempotencyStore;

  constructor(private readonly database: DatabaseHandle) {
    this.idempotency = new IdempotencyStore(database);
  }

  create(
    input: Pick<ExecutionResult, "id" | "taskId" | "sessionId" | "evidence">,
    idempotencyKey: string
  ): ExecutionResult {
    return this.idempotency.getOrCreate(idempotencyKey, "create-execution-result", () => {
      const createdAt = new Date().toISOString();
      this.database.db.prepare(`
        INSERT INTO execution_results(id, task_id, session_id, evidence_json, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(input.id, input.taskId, input.sessionId, JSON.stringify(input.evidence), createdAt);
      refreshTaskSearch(this.database, input.taskId);
      return { ...input, createdAt, version: 1 };
    });
  }

  listByTask(taskId: string): ExecutionResult[] {
    return (this.database.db.prepare(
      "SELECT * FROM execution_results WHERE task_id = ? ORDER BY created_at DESC, id"
    ).all(taskId) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id), taskId: String(row.task_id), sessionId: String(row.session_id),
      evidence: JSON.parse(String(row.evidence_json)) as ExecutionResult["evidence"], createdAt: String(row.created_at),
      version: Number(row.version)
    }));
  }
}
