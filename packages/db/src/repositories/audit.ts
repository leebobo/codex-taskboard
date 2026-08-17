import type { AuditEvent } from "../../../domain/src/index.js";
import type { DatabaseHandle } from "../database.js";

export class AuditRepository {
  constructor(private readonly database: DatabaseHandle) {}

  append(event: AuditEvent): void {
    this.database.db.prepare(`
      INSERT INTO audit_events(
        id, entity_type, entity_id, operation, actor, source, previous_json, next_json,
        correlation_id, idempotency_key, timestamp
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      event.id,
      event.entityType,
      event.entityId,
      event.operation,
      event.actor,
      event.source,
      event.previous ? JSON.stringify(event.previous) : null,
      event.next ? JSON.stringify(event.next) : null,
      event.correlationId,
      event.idempotencyKey,
      event.timestamp
    );
  }

  appendOnce(event: AuditEvent): void {
    if (event.idempotencyKey) {
      const existing = this.database.db.prepare(
        "SELECT 1 FROM audit_events WHERE idempotency_key = ? AND operation = ?"
      ).get(event.idempotencyKey, event.operation);
      if (existing) return;
    }
    this.append(event);
  }

  listForEntity(entityType: string, entityId: string): AuditEvent[] {
    return (this.database.db.prepare(
      "SELECT * FROM audit_events WHERE entity_type = ? AND entity_id = ? ORDER BY timestamp DESC, id"
    ).all(entityType, entityId) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id), entityType: String(row.entity_type), entityId: String(row.entity_id), operation: String(row.operation),
      actor: row.actor as AuditEvent["actor"], source: String(row.source),
      previous: row.previous_json ? JSON.parse(String(row.previous_json)) as Record<string, unknown> : null,
      next: row.next_json ? JSON.parse(String(row.next_json)) as Record<string, unknown> : null,
      correlationId: String(row.correlation_id), idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : null,
      timestamp: String(row.timestamp)
    }));
  }
}
