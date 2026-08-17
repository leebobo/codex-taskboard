import type { DatabaseHandle } from "../../db/src/index.js";

const ENTITY_TABLES = [
  "projects",
  "tasks",
  "session_associations",
  "comments",
  "attachments",
  "execution_results",
  "unread_events",
  "audit_events",
] as const;

export interface TaskboardDiagnosticsSnapshot {
  databaseHealthy: boolean;
  integrityCode: "ok" | "failed";
  entityCounts: Record<(typeof ENTITY_TABLES)[number], number>;
}

export class TaskboardDiagnosticsService {
  constructor(private readonly database: DatabaseHandle) {}

  snapshot(): TaskboardDiagnosticsSnapshot {
    try {
      const integrity = this.database.db.prepare("PRAGMA integrity_check").get() as { integrity_check?: unknown } | undefined;
      const entityCounts = Object.fromEntries(ENTITY_TABLES.map((table) => [
        table,
        (this.database.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count,
      ])) as TaskboardDiagnosticsSnapshot["entityCounts"];

      return {
        databaseHealthy: integrity?.integrity_check === "ok",
        integrityCode: integrity?.integrity_check === "ok" ? "ok" : "failed",
        entityCounts,
      };
    } catch {
      return {
        databaseHealthy: false,
        integrityCode: "failed",
        entityCounts: Object.fromEntries(ENTITY_TABLES.map((table) => [table, 0])) as TaskboardDiagnosticsSnapshot["entityCounts"],
      };
    }
  }
}
