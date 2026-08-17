import {
  appendData,
  copyProjectGraph,
  copyTaskGraph,
  deepEqual,
  emptyReport
} from "./conflicts.js";
import { selectProjectGraph } from "./conflicts.js";
import type { BackupData, ImportReport } from "./types.js";

export interface ImportIncrementalInput {
  local: BackupData;
  imported: BackupData;
  createId: (kind: string, originalId: string) => string;
  commit?: (data: BackupData, report: ImportReport) => Promise<void> | void;
}

function cloneData(data: BackupData): BackupData {
  return structuredClone(data);
}

export async function importIncremental(input: ImportIncrementalInput): Promise<{
  data: BackupData;
  report: ImportReport;
}> {
  const next = cloneData(input.local);
  const report = emptyReport();
  const copiedProjects = new Set<string>();
  const handledTasks = new Set<string>();

  for (const project of input.imported.projects) {
    const local = input.local.projects.find((item) => item.id === project.id);
    if (!local) {
      const graph = selectProjectGraph(input.imported, project.id);
      appendData(next, graph, report);
      handledTasksForProject(input.imported, project.id, handledTasks);
    } else {
      const columnMerge = inspectColumns(input.local, input.imported, project.id);
      if (!deepEqual(local, project) || columnMerge.conflict) {
        const graph = copyProjectGraph(input.imported, project.id, input.createId, report);
        appendData(next, graph);
        copiedProjects.add(project.id);
        handledTasksForProject(input.imported, project.id, handledTasks);
      } else {
        report.skipped.projects += 1;
        next.columns.push(...structuredClone(columnMerge.added));
        report.added.columns += columnMerge.added.length;
        report.skipped.columns += columnMerge.skipped;
      }
    }
  }

  for (const task of input.imported.tasks) {
    if (handledTasks.has(task.id) || copiedProjects.has(task.projectId)) continue;
    const local = input.local.tasks.find((item) => item.id === task.id);
    if (!local) {
      next.tasks.push(cloneData({ ...input.imported, tasks: [task] }).tasks[0]!);
      report.added.tasks += 1;
      appendOwnedRelations(next, input.imported, task.id, report);
    } else if (deepEqual(local, task)) {
      report.skipped.tasks += 1;
      markOwnedRelationsSkipped(input.imported, task.id, report);
    } else {
      const graph = copyTaskGraph(input.imported, task.id, input.createId, report);
      appendData(next, graph);
      for (const item of graph.tasks) handledTasks.add(item.sourceTaskId ?? item.id);
    }
  }

  await input.commit?.(next, report);
  return { data: next, report };
}

function inspectColumns(local: BackupData, imported: BackupData, projectId: string): {
  conflict: boolean;
  added: BackupData["columns"];
  skipped: number;
} {
  const importedColumns = imported.columns.filter((column) => column.projectId === projectId);
  const localColumns = local.columns.filter((column) => column.projectId === projectId);
  const systemTypes = new Set(["todo", "in_progress", "in_review", "done"]);
  const importedSystemTypes = importedColumns.filter((column) => systemTypes.has(column.semanticType)).map((column) => column.semanticType);
  if (new Set(importedSystemTypes).size !== 4) throw new Error("BACKUP_SYSTEM_COLUMNS_INVALID");
  const added: BackupData["columns"] = [];
  let skipped = 0;
  for (const column of importedColumns) {
    const existing = localColumns.find((item) => item.id === column.id);
    if (existing) {
      if (!deepEqual(existing, column)) return { conflict: true, added: [], skipped: 0 };
      skipped += 1;
      continue;
    }
    if (column.semanticType !== "custom") return { conflict: true, added: [], skipped: 0 };
    added.push(column);
  }
  return { conflict: false, added, skipped };
}

function handledTasksForProject(data: BackupData, projectId: string, target: Set<string>): void {
  for (const task of data.tasks) if (task.projectId === projectId) target.add(task.id);
}

function appendOwnedRelations(target: BackupData, imported: BackupData, taskId: string, report: ImportReport): void {
  for (const collection of ["comments", "attachments", "sessions", "executionResults"] as const) {
    const items = imported[collection].filter((item) => item.taskId === taskId);
    target[collection].push(...items as never[]);
    report.added[collection] += items.length;
  }
  const audit = imported.auditEvents.filter((item) => item.entityType === "task" && item.entityId === taskId);
  target.auditEvents.push(...audit);
  report.added.auditEvents += audit.length;
}

function markOwnedRelationsSkipped(imported: BackupData, taskId: string, report: ImportReport): void {
  for (const collection of ["comments", "attachments", "sessions", "executionResults"] as const) {
    report.skipped[collection] += imported[collection].filter((item) => item.taskId === taskId).length;
  }
  report.skipped.auditEvents += imported.auditEvents.filter(
    (item) => item.entityType === "task" && item.entityId === taskId
  ).length;
}
