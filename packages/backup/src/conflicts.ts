import { descendantsOf, remapTask, remapTaskRelations, type IdMap } from "./relationships.js";
import type { BackupData, ImportReport } from "./types.js";

const COLLECTIONS = [
  "projects", "columns", "tasks", "comments", "attachments", "sessions", "executionResults", "auditEvents"
] as const;
type CollectionName = typeof COLLECTIONS[number];

function emptyCounts(): Record<CollectionName, number> {
  return Object.fromEntries(COLLECTIONS.map((name) => [name, 0])) as Record<CollectionName, number>;
}

export function emptyReport(): ImportReport {
  return {
    added: emptyCounts(),
    skipped: emptyCounts(),
    conflictCopies: { projects: 0, tasks: 0 },
    remappedRelationships: 0,
    attachmentFailures: []
  };
}

export function deepEqual(left: unknown, right: unknown): boolean {
  const normalize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(normalize);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !["createdAt", "updatedAt", "lastReportedAt", "timestamp"].includes(key))
      .map(([key, item]) => [key, normalize(item)]));
  };
  return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
}

export function copyProjectGraph(
  imported: BackupData,
  projectId: string,
  createId: (kind: string, id: string) => string,
  report: ImportReport
): BackupData {
  const project = imported.projects.find((item) => item.id === projectId)!;
  const nextProjectId = createId("project", project.id);
  const projectIds: IdMap = new Map([[project.id, nextProjectId]]);
  const columns = imported.columns.filter((column) => column.projectId === projectId);
  const columnIds: IdMap = new Map(columns.map((column) => [column.id, createId("column", column.id)]));
  const tasks = imported.tasks.filter((task) => task.projectId === projectId);
  const taskIds: IdMap = new Map(tasks.map((task) => [task.id, createId("task", task.id)]));
  report.conflictCopies.projects += 1;
  report.conflictCopies.tasks += tasks.length;
  report.remappedRelationships += columns.length + tasks.length;
  const relations = remapTaskRelations(imported, taskIds, createId);
  const projectAuditEvents = imported.auditEvents
    .filter((item) => item.entityType === "project" && item.entityId === projectId)
    .map((item) => ({
      ...item,
      id: createId("audit", item.id),
      entityId: nextProjectId
    }));
  return {
    projects: [{
      ...project,
      id: nextProjectId,
      name: `${project.name} (imported conflict)`,
      path: `${project.path} (imported conflict ${nextProjectId.slice(-8)})`
    }],
    columns: columns.map((column) => ({
      ...column,
      id: columnIds.get(column.id)!,
      projectId: nextProjectId
    })),
    tasks: tasks.map((task) => remapTask(task, projectIds, columnIds, taskIds)),
    comments: relations.comments,
    attachments: relations.attachments,
    sessions: relations.sessions,
    executionResults: relations.executionResults,
    auditEvents: [...relations.auditEvents, ...projectAuditEvents]
  };
}

export function selectProjectGraph(imported: BackupData, projectId: string): BackupData {
  const project = imported.projects.find((item) => item.id === projectId)!;
  const tasks = imported.tasks.filter((task) => task.projectId === projectId);
  const taskIds = new Set(tasks.map((task) => task.id));
  return {
    projects: [structuredClone(project)],
    columns: structuredClone(imported.columns.filter((column) => column.projectId === projectId)),
    tasks: structuredClone(tasks),
    comments: structuredClone(imported.comments.filter((item) => taskIds.has(item.taskId))),
    attachments: structuredClone(imported.attachments.filter((item) => taskIds.has(item.taskId))),
    sessions: structuredClone(imported.sessions.filter((item) => taskIds.has(item.taskId))),
    executionResults: structuredClone(imported.executionResults.filter((item) => taskIds.has(item.taskId))),
    auditEvents: structuredClone(imported.auditEvents.filter((item) => (item.entityType === "project" && item.entityId === projectId) || (item.entityType === "task" && taskIds.has(item.entityId))))
  };
}

export function copyTaskGraph(
  imported: BackupData,
  rootTaskId: string,
  createId: (kind: string, id: string) => string,
  report: ImportReport
): BackupData {
  const graphIds = descendantsOf(imported.tasks, rootTaskId);
  const tasks = imported.tasks.filter((task) => graphIds.has(task.id));
  const taskIds: IdMap = new Map(tasks.map((task) => [task.id, createId("task", task.id)]));
  report.conflictCopies.tasks += tasks.length;
  report.remappedRelationships += tasks.reduce((sum, task) =>
    sum + Number(task.parentTaskId !== null) + task.dependencies.length + task.blockedBy.length, 0);
  const relations = remapTaskRelations(imported, taskIds, createId);
  return {
    projects: [],
    columns: [],
    tasks: tasks.map((task) => remapTask(task, new Map(), new Map(), taskIds)),
    comments: relations.comments,
    attachments: relations.attachments,
    sessions: relations.sessions,
    executionResults: relations.executionResults,
    auditEvents: relations.auditEvents
  };
}

export function appendData(target: BackupData, source: BackupData, report?: ImportReport): void {
  for (const collection of COLLECTIONS) {
    target[collection].push(...source[collection] as never[]);
    if (report) report.added[collection] += source[collection].length;
  }
}
