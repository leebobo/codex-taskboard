import type { Column, Project } from "../../../domain/src/index.js";
import { DomainError } from "../../../domain/src/index.js";
import type { DatabaseHandle } from "../database.js";

export interface CreateProjectInput {
  id: string;
  name: string;
  path: string;
  type: "git" | "directory";
  defaultBranch?: string | null;
  worktreeBasePath?: string | null;
}

export interface CreateColumnInput {
  id: string;
  projectId: string;
  name: string;
  semanticType: Column["semanticType"];
  order?: number;
  hidden?: boolean;
  colorToken?: string;
  wipLimit?: number | null;
}

export interface UpdateColumnInput {
  name?: string;
  hidden?: boolean;
  wipLimit?: number | null;
}

const SYSTEM_COLUMNS: Array<Pick<CreateColumnInput, "name" | "semanticType" | "colorToken">> = [
  { name: "Todo", semanticType: "todo", colorToken: "neutral" },
  { name: "In progress", semanticType: "in_progress", colorToken: "blue" },
  { name: "In review", semanticType: "in_review", colorToken: "amber" },
  { name: "Done", semanticType: "done", colorToken: "green" }
];

function rowToProject(row: Record<string, unknown>): Project {
  return {
    id: String(row.id),
    name: String(row.name),
    path: String(row.path),
    type: row.type as Project["type"],
    defaultBranch: row.default_branch === null ? null : String(row.default_branch),
    worktreeBasePath: row.worktree_base_path === null ? null : String(row.worktree_base_path),
    archived: Boolean(row.archived),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    version: Number(row.version)
  };
}

function rowToColumn(row: Record<string, unknown>): Column {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    name: String(row.name),
    semanticType: row.semantic_type as Column["semanticType"],
    order: Number(row.position),
    hidden: Boolean(row.hidden),
    colorToken: String(row.color_token),
    wipLimit: row.wip_limit === null ? null : Number(row.wip_limit),
    version: Number(row.version)
  };
}

export class ProjectRepository {
  constructor(private readonly database: DatabaseHandle) {}

  create(input: CreateProjectInput): Project {
    return this.database.transaction(() => {
      const now = new Date().toISOString();
      this.database.db.prepare(`
        INSERT INTO projects(
          id, name, path, type, default_branch, worktree_base_path, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        input.id,
        input.name,
        input.path,
        input.type,
        input.defaultBranch ?? null,
        input.worktreeBasePath ?? null,
        now,
        now
      );
      SYSTEM_COLUMNS.forEach((column, index) => {
        this.createColumn({
          id: `${input.id}:${column.semanticType}`,
          projectId: input.id,
          name: column.name,
          semanticType: column.semanticType,
          colorToken: column.colorToken,
          order: index
        });
      });
      return this.get(input.id)!;
    });
  }

  get(id: string): Project | undefined {
    const row = this.database.db.prepare("SELECT * FROM projects WHERE id = ?").get(id);
    return row ? rowToProject(row as Record<string, unknown>) : undefined;
  }

  findByPath(path: string): Project | undefined {
    const row = this.database.db.prepare("SELECT * FROM projects WHERE path = ?").get(path);
    return row ? rowToProject(row as Record<string, unknown>) : undefined;
  }

  list(): Project[] {
    return this.database.db.prepare("SELECT * FROM projects ORDER BY name, id")
      .all()
      .map((row) => rowToProject(row as Record<string, unknown>));
  }

  createColumn(input: CreateColumnInput): Column {
    const order = input.order ?? Number((this.database.db.prepare(
      "SELECT COALESCE(MAX(position), -1) + 1 AS next_position FROM columns WHERE project_id = ?"
    ).get(input.projectId) as { next_position: number }).next_position);
    this.database.db.prepare(`
      INSERT INTO columns(
        id, project_id, name, semantic_type, position, hidden, color_token, wip_limit
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      input.id,
      input.projectId,
      input.name,
      input.semanticType,
      order,
      input.hidden ? 1 : 0,
      input.colorToken ?? "neutral",
      input.wipLimit ?? null
    );
    const row = this.database.db.prepare("SELECT * FROM columns WHERE id = ?").get(input.id);
    return rowToColumn(row as Record<string, unknown>);
  }

  listColumns(projectId: string): Column[] {
    return this.database.db.prepare(
      "SELECT * FROM columns WHERE project_id = ? ORDER BY position, id"
    ).all(projectId).map((row) => rowToColumn(row as Record<string, unknown>));
  }

  getColumn(id: string): Column | undefined {
    const row = this.database.db.prepare("SELECT * FROM columns WHERE id = ?").get(id);
    return row ? rowToColumn(row as Record<string, unknown>) : undefined;
  }

  updateColumn(id: string, expectedVersion: number, patch: UpdateColumnInput): Column {
    const current = this.getColumn(id);
    if (!current) throw new DomainError("INVALID_TRANSITION", "Column does not exist.", { columnId: id });
    if (current.version !== expectedVersion) throw new DomainError("VERSION_CONFLICT", "Column version is stale.", { latest: current });
    const name = patch.name === undefined ? current.name : patch.name.trim();
    if (!name) throw new DomainError("INVALID_TRANSITION", "Column name is required.");
    if (patch.wipLimit !== undefined && patch.wipLimit !== null && (!Number.isInteger(patch.wipLimit) || patch.wipLimit < 1)) {
      throw new DomainError("INVALID_TRANSITION", "WIP limit must be a positive integer.");
    }
    const result = this.database.db.prepare(`
      UPDATE columns SET name = ?, hidden = ?, wip_limit = ?, version = version + 1
      WHERE id = ? AND version = ?
    `).run(name, (patch.hidden ?? current.hidden) ? 1 : 0, patch.wipLimit === undefined ? current.wipLimit : patch.wipLimit, id, expectedVersion);
    if (Number(result.changes) !== 1) throw new DomainError("VERSION_CONFLICT", "Column changed during update.", { latest: this.getColumn(id) });
    return this.getColumn(id)!;
  }

  reorderColumn(id: string, expectedVersion: number, targetPosition: number): Column {
    const current = this.getColumn(id);
    if (!current) throw new DomainError("INVALID_TRANSITION", "Column does not exist.", { columnId: id });
    if (current.version !== expectedVersion) throw new DomainError("VERSION_CONFLICT", "Column version is stale.", { latest: current });
    return this.database.transaction(() => {
      const ids = this.listColumns(current.projectId).filter((column) => column.id !== id).map((column) => column.id);
      ids.splice(Math.min(Math.max(0, targetPosition), ids.length), 0, id);
      const update = this.database.db.prepare("UPDATE columns SET position = ?, version = version + 1 WHERE id = ?");
      ids.forEach((columnId, position) => update.run(position, columnId));
      return this.getColumn(id)!;
    });
  }
}
