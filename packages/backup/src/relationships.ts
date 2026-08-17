import type { BackupData, BackupTask } from "./types.js";

export type IdMap = Map<string, string>;

function mapped(map: IdMap, id: string | null): string | null {
  return id === null ? null : map.get(id) ?? id;
}

export function remapTask(task: BackupTask, projectIds: IdMap, columnIds: IdMap, taskIds: IdMap): BackupTask {
  const nextId = taskIds.get(task.id);
  return {
    ...task,
    id: nextId ?? task.id,
    key: nextId && task.key ? `${task.key}-COPY-${nextId.slice(-6)}` : task.key,
    projectId: projectIds.get(task.projectId) ?? task.projectId,
    columnId: columnIds.get(task.columnId) ?? task.columnId,
    visualColumnId: columnIds.get(task.visualColumnId) ?? task.visualColumnId,
    parentTaskId: mapped(taskIds, task.parentTaskId),
    sourceTaskId: taskIds.has(task.id) ? task.id : mapped(taskIds, task.sourceTaskId),
    dependencies: task.dependencies.map((id) => taskIds.get(id) ?? id),
    blockedBy: task.blockedBy.map((id) => taskIds.get(id) ?? id)
  };
}

export function remapTaskRelations(
  data: BackupData,
  taskIds: IdMap,
  createId: (kind: string, id: string) => string
): BackupData {
  const selected = (taskId: string) => taskIds.has(taskId);
  return {
    ...data,
    comments: data.comments.filter((item) => selected(item.taskId)).map((item) => ({
      ...item,
      id: createId("comment", item.id),
      taskId: taskIds.get(item.taskId)!
    })),
    attachments: data.attachments.filter((item) => selected(item.taskId)).map((item) => ({
      ...item,
      id: createId("attachment", item.id),
      taskId: taskIds.get(item.taskId)!,
      sourceAttachmentId: item.sourceAttachmentId ?? item.id
    })),
    sessions: data.sessions.filter((item) => selected(item.taskId)).map((item) => ({
      ...item,
      id: createId("association", item.id),
      taskId: taskIds.get(item.taskId)!
    })),
    executionResults: data.executionResults.filter((item) => selected(item.taskId)).map((item) => ({
      ...item,
      id: createId("result", item.id),
      taskId: taskIds.get(item.taskId)!
    })),
    auditEvents: data.auditEvents.filter((item) => item.entityType === "task" && taskIds.has(item.entityId)).map((item) => ({
      ...item,
      id: createId("audit", item.id),
      entityId: taskIds.get(item.entityId)!
    }))
  };
}

export function descendantsOf(tasks: BackupTask[], rootId: string): Set<string> {
  const ids = new Set([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const task of tasks) {
      if (task.parentTaskId && ids.has(task.parentTaskId) && !ids.has(task.id)) {
        ids.add(task.id);
        changed = true;
      }
    }
  }
  return ids;
}
