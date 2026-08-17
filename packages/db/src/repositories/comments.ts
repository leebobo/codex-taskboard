import type { Comment } from "../../../domain/src/index.js";
import type { DatabaseHandle } from "../database.js";
import { IdempotencyStore } from "../idempotency.js";
import { refreshTaskSearch } from "../search-index.js";

export class CommentRepository {
  private readonly idempotency: IdempotencyStore;

  constructor(private readonly database: DatabaseHandle) {
    this.idempotency = new IdempotencyStore(database);
  }

  create(
    input: Pick<Comment, "id" | "taskId" | "author" | "body">,
    idempotencyKey: string
  ): Comment {
    return this.idempotency.getOrCreate(idempotencyKey, "create-comment", () => {
      const createdAt = new Date().toISOString();
      this.database.db.prepare(
        "INSERT INTO comments(id, task_id, author, body, created_at) VALUES (?, ?, ?, ?, ?)"
      ).run(input.id, input.taskId, input.author, input.body, createdAt);
      refreshTaskSearch(this.database, input.taskId);
      return { ...input, createdAt, version: 1 };
    });
  }

  listByTask(taskId: string): Comment[] {
    return (this.database.db.prepare(
      "SELECT * FROM comments WHERE task_id = ? ORDER BY created_at, id"
    ).all(taskId) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id), taskId: String(row.task_id), author: row.author as Comment["author"], body: String(row.body),
      createdAt: String(row.created_at), version: Number(row.version)
    }));
  }
}
