import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export interface OpenDatabaseOptions {
  databasePath: string;
}

export class DatabaseHandle {
  private transactionDepth = 0;

  constructor(public readonly db: DatabaseSync) {}

  close(): void {
    this.db.close();
  }

  transaction<T>(operation: () => T): T {
    const savepoint = `taskboard_${this.transactionDepth}`;
    if (this.transactionDepth === 0) this.db.exec("BEGIN IMMEDIATE");
    else this.db.exec(`SAVEPOINT ${savepoint}`);
    this.transactionDepth += 1;
    try {
      const result = operation();
      this.transactionDepth -= 1;
      if (this.transactionDepth === 0) this.db.exec("COMMIT");
      else this.db.exec(`RELEASE SAVEPOINT ${savepoint}`);
      return result;
    } catch (error) {
      this.transactionDepth -= 1;
      if (this.transactionDepth === 0) this.db.exec("ROLLBACK");
      else {
        this.db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        this.db.exec(`RELEASE SAVEPOINT ${savepoint}`);
      }
      throw error;
    }
  }
}

function readMigration(fileName: string): string {
  return readFileSync(join(dirname(fileURLToPath(import.meta.url)), "migrations", fileName), "utf8");
}

export function openDatabase(options: OpenDatabaseOptions): DatabaseHandle {
  const db = new DatabaseSync(options.databasePath);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  const handle = new DatabaseHandle(db);
  for (const [version, fileName] of [[1, "001_initial.sql"], [2, "002_fts.sql"], [3, "003_order_and_audit.sql"]] as const) {
    const migrationTableExists = db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'"
    ).get();
    const applied = migrationTableExists
      ? db.prepare("SELECT 1 FROM schema_migrations WHERE version = ?").get(version)
      : undefined;
    if (!applied) {
      handle.transaction(() => {
        db.exec(readMigration(fileName));
        db.prepare("INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)")
          .run(version, new Date().toISOString());
      });
    }
  }
  return handle;
}

export function mergeTransaction<T>(database: DatabaseHandle, operation: () => T): T {
  return database.transaction(operation);
}
