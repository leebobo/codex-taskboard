export interface AuditEvent {
  id: string;
  entityType: string;
  entityId: string;
  operation: string;
  actor: "user" | "codex" | "system";
  source: string;
  previous: Record<string, unknown> | null;
  next: Record<string, unknown> | null;
  correlationId: string;
  idempotencyKey: string | null;
  timestamp: string;
}

export interface AuditEventInput extends Omit<AuditEvent, "timestamp" | "idempotencyKey"> {
  idempotencyKey?: string | null;
  now?: () => Date;
}

export function createAuditEvent(input: AuditEventInput): AuditEvent {
  return {
    id: input.id,
    entityType: input.entityType,
    entityId: input.entityId,
    operation: input.operation,
    actor: input.actor,
    source: input.source,
    previous: input.previous,
    next: input.next,
    correlationId: input.correlationId,
    idempotencyKey: input.idempotencyKey ?? null,
    timestamp: (input.now ?? (() => new Date()))().toISOString()
  };
}
