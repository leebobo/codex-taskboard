import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import { openDatabase, ProjectRepository, type DatabaseHandle } from "../packages/db/src/index.js";
import { TaskboardUiService } from "../packages/mcp/src/ui-service.js";

export interface PerformanceCheckOptions {
  projectCount?: number;
  tasksPerProject?: number;
  auditsPerTask?: number;
  boardLimitMs?: number;
  searchLimitMs?: number;
}

export interface PerformanceCheckResult {
  counts: { projects: number; tasks: number; audits: number };
  boardTaskCount: number;
  searchResultCount: number;
  timings: { boardMs: number; searchMs: number };
  limits: { boardMs: number; searchMs: number };
}

export async function runPerformanceCheck(options: PerformanceCheckOptions = {}): Promise<PerformanceCheckResult> {
  const projectCount = options.projectCount ?? 50;
  const tasksPerProject = options.tasksPerProject ?? 2_000;
  const auditsPerTask = options.auditsPerTask ?? 5;
  const boardLimitMs = options.boardLimitMs ?? 2_000;
  const searchLimitMs = options.searchLimitMs ?? 1_000;
  const tempRoot = await mkdtemp(join(tmpdir(), "codex-taskboard-perf-"));
  let database: DatabaseHandle | undefined;

  try {
    const databasePath = join(tempRoot, "performance.sqlite3");
    database = openDatabase({ databasePath });
    const projects = new ProjectRepository(database);
    for (let projectIndex = 0; projectIndex < projectCount; projectIndex += 1) {
      projects.create({
        id: `project-${projectIndex}`,
        name: `Performance project ${projectIndex}`,
        path: join(tempRoot, "project-data", String(projectIndex)),
        type: projectIndex % 2 === 0 ? "git" : "directory",
        defaultBranch: projectIndex % 2 === 0 ? "main" : null,
      });
    }

    const insertTask = database.db.prepare(`
      INSERT INTO tasks(
        id, task_key, project_id, column_id, visual_column_id, title, description,
        acceptance_criteria_json, lifecycle_state, priority, execution_mode,
        task_position, unread_kinds_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 'todo', 'medium', 'current_directory', ?, ?, ?, ?)
    `);
    const insertSearch = database.db.prepare(`
      INSERT INTO task_search(
        task_id, title, description, acceptance_criteria, comments, execution_results, session_summaries
      ) VALUES (?, ?, ?, '', '', '', '')
    `);
    const insertAudit = database.db.prepare(`
      INSERT INTO audit_events(
        id, entity_type, entity_id, operation, actor, source,
        previous_json, next_json, correlation_id, idempotency_key, timestamp
      ) VALUES (?, 'task', ?, 'performance.seeded', 'system', 'performance-check', NULL, NULL, ?, NULL, ?)
    `);
    const now = new Date().toISOString();

    database.transaction(() => {
      for (let projectIndex = 0; projectIndex < projectCount; projectIndex += 1) {
        const projectId = `project-${projectIndex}`;
        const columnId = `${projectId}:todo`;
        for (let taskIndex = 0; taskIndex < tasksPerProject; taskIndex += 1) {
          const globalIndex = projectIndex * tasksPerProject + taskIndex;
          const taskId = `task-${globalIndex}`;
          const title = globalIndex % 500 === 0
            ? `Performance needle task ${globalIndex}`
            : `Performance task ${globalIndex}`;
          const description = `Offline benchmark record ${globalIndex}`;
          insertTask.run(
            taskId,
            `PERF-${globalIndex + 1}`,
            projectId,
            columnId,
            columnId,
            title,
            description,
            taskIndex,
            globalIndex % 25 === 0 ? '["result"]' : "[]",
            now,
            now,
          );
          insertSearch.run(taskId, title, description);
          for (let auditIndex = 0; auditIndex < auditsPerTask; auditIndex += 1) {
            insertAudit.run(
              `audit-${globalIndex}-${auditIndex}`,
              taskId,
              `correlation-${globalIndex}-${auditIndex}`,
              now,
            );
          }
        }
      }
    });

    const ui = new TaskboardUiService(database, { storagePath: databasePath });
    const boardStarted = performance.now();
    const snapshot = ui.snapshot("project-0");
    const boardMs = performance.now() - boardStarted;
    const searchStarted = performance.now();
    const searchResults = ui.search("needle");
    const searchMs = performance.now() - searchStarted;
    const count = (table: "projects" | "tasks" | "audit_events") => Number((
      database!.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }
    ).count);
    const result: PerformanceCheckResult = {
      counts: { projects: count("projects"), tasks: count("tasks"), audits: count("audit_events") },
      boardTaskCount: snapshot.tasks.length,
      searchResultCount: searchResults.length,
      timings: { boardMs: roundMs(boardMs), searchMs: roundMs(searchMs) },
      limits: { boardMs: boardLimitMs, searchMs: searchLimitMs },
    };

    if (snapshot.tasks.length !== tasksPerProject) {
      throw new Error(`Board returned ${snapshot.tasks.length} tasks; expected ${tasksPerProject}.`);
    }
    if (searchResults.length === 0) throw new Error("FTS benchmark query returned no results.");
    if (boardMs >= boardLimitMs) throw new Error(`Board load ${roundMs(boardMs)}ms exceeded ${boardLimitMs}ms.`);
    if (searchMs >= searchLimitMs) throw new Error(`Search ${roundMs(searchMs)}ms exceeded ${searchLimitMs}ms.`);
    return result;
  } finally {
    database?.close();
    await rm(tempRoot, { recursive: true, force: true });
  }
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  process.stdout.write(`${JSON.stringify(await runPerformanceCheck(), null, 2)}\n`);
}
