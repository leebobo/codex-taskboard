import type { DatabaseHandle } from "./database.js";

export class IdempotencyStore {
  private readonly inFlight = new Map<string, { operation: string; promise: Promise<unknown> }>();

  constructor(private readonly database: DatabaseHandle) {}

  getOrCreate<T>(key: string, operation: string, resultFactory: () => T): T {
    const existing = this.database.db
      .prepare("SELECT operation, result_json FROM idempotency_results WHERE idempotency_key = ?")
      .get(key) as { operation: string; result_json: string } | undefined;
    if (existing) {
      if (existing.operation !== operation) {
        throw new Error("IDEMPOTENCY_KEY_REUSED_FOR_DIFFERENT_OPERATION");
      }
      return JSON.parse(existing.result_json) as T;
    }
    return this.database.transaction(() => {
      const result = resultFactory();
      this.database.db.prepare(
        "INSERT INTO idempotency_results(idempotency_key, operation, result_json, created_at) VALUES (?, ?, ?, ?)"
      ).run(key, operation, JSON.stringify(result), new Date().toISOString());
      return result;
    });
  }

  async getOrCreateAsync<T>(
    key: string,
    operation: string,
    resultFactory: () => Promise<T>
  ): Promise<T> {
    const existing = this.read<T>(key, operation);
    if (existing.found) return existing.value;

    const pending = this.inFlight.get(key);
    if (pending) {
      if (pending.operation !== operation) {
        throw new Error("IDEMPOTENCY_KEY_REUSED_FOR_DIFFERENT_OPERATION");
      }
      return pending.promise as Promise<T>;
    }

    const promise = (async () => {
      const result = await resultFactory();
      this.database.transaction(() => {
        const replay = this.read<T>(key, operation);
        if (!replay.found) {
          this.database.db.prepare(
            "INSERT INTO idempotency_results(idempotency_key, operation, result_json, created_at) VALUES (?, ?, ?, ?)"
          ).run(key, operation, JSON.stringify(result), new Date().toISOString());
        }
      });
      return result;
    })();
    this.inFlight.set(key, { operation, promise });
    try {
      return await promise;
    } finally {
      this.inFlight.delete(key);
    }
  }

  private read<T>(key: string, operation: string): { found: true; value: T } | { found: false } {
    const existing = this.database.db
      .prepare("SELECT operation, result_json FROM idempotency_results WHERE idempotency_key = ?")
      .get(key) as { operation: string; result_json: string } | undefined;
    if (!existing) return { found: false };
    if (existing.operation !== operation) {
      throw new Error("IDEMPOTENCY_KEY_REUSED_FOR_DIFFERENT_OPERATION");
    }
    return { found: true, value: JSON.parse(existing.result_json) as T };
  }
}
