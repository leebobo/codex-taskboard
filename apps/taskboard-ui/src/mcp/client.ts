import { App, PostMessageTransport } from "@modelcontextprotocol/ext-apps";
import type { BrowserCreateTaskInput, ImportPreview, ImportSummary, SearchResult, TaskDetailSnapshot, TaskboardApi, TaskboardSnapshot, UpdateTaskInput } from "../api/types.js";

function structured<T>(result: { structuredContent?: Record<string, unknown>; isError?: boolean }): T {
  if (result.isError) {
    const error = result.structuredContent?.error as { message?: string } | undefined;
    throw new Error(error?.message ?? "Taskboard operation failed.");
  }
  return result.structuredContent as T;
}

export class TaskboardMcpClient implements TaskboardApi {
  readonly app = new App({ name: "codex-taskboard-ui", version: "0.1.0" }, {});

  constructor(private readonly parent: Window = window.parent) {}

  async connect(): Promise<void> {
    await this.app.connect(new PostMessageTransport(this.parent, this.parent));
    const host = this.app.getHostContext();
    if (host?.availableDisplayModes?.includes("fullscreen")) {
      await this.app.requestDisplayMode({ mode: "fullscreen" }).catch(() => undefined);
    }
  }

  private async call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    return structured<T>(await this.app.callServerTool({ name, arguments: args }));
  }
  snapshot(projectId?: string) { return this.call<TaskboardSnapshot>("taskboard_ui_snapshot", { projectId }); }
  detail(taskId: string) { return this.call<TaskDetailSnapshot>("taskboard_ui_task_detail", { taskId }); }
  search(query: string) { return this.call<SearchResult[]>("taskboard_ui_search", { query }); }
  recycleBin() { return this.call<import("../api/types.js").BoardTask[]>("taskboard_ui_recycle_bin"); }
  moveTask(input: { taskId: string; targetColumnId: string; expectedVersion: number; targetPosition?: number }) { return this.call<TaskboardSnapshot>("taskboard_ui_move_task", input); }
  moveTasks(input: { tasks: Array<{ taskId: string; expectedVersion: number }>; targetColumnId: string }) { return this.call<TaskboardSnapshot>("taskboard_ui_move_tasks", input); }
  acceptReview(input: { taskId: string; expectedVersion: number; note: string; confirmationToken: string }) { return this.call<TaskboardSnapshot>("taskboard_ui_accept_review", input); }
  rejectReview(input: { taskId: string; expectedVersion: number; reason: string }) { return this.call<TaskboardSnapshot>("taskboard_ui_reject_review", input); }
  duplicateTask(input: { taskId: string; mode: "copy" | "subtask"; idempotencyKey: string }) { return this.call<TaskboardSnapshot>("taskboard_ui_duplicate_task", input); }
  markRead(input: { taskIds: string[] }) { return this.call<TaskboardSnapshot>("taskboard_ui_mark_read", input); }
  archiveTasks(input: { tasks: Array<{ taskId: string; expectedVersion: number }>; archived?: boolean }) { return this.call<TaskboardSnapshot>("taskboard_ui_archive_tasks", input); }
  exportBackup() { return this.call<{ fileName: string } | { cancelled: true }>("taskboard_ui_export_backup"); }
  prepareImport() { return this.call<ImportPreview | { cancelled: true }>("taskboard_ui_prepare_import"); }
  confirmImport(input: { selectionId: string; confirmationToken: string }) { return this.call<ImportSummary>("taskboard_ui_confirm_import", input); }
  softDelete(input: { taskId: string; expectedVersion: number }) { return this.call<TaskboardSnapshot>("taskboard_ui_soft_delete", input); }
  restoreTask(input: { taskId: string; expectedVersion: number }) { return this.call<TaskboardSnapshot>("taskboard_ui_restore_task", input); }
  preparePurge(input: { taskId: string }) { return this.call<{ selectionId: string; confirmationToken: string; impact: import("../api/types.js").ImpactSummary }>("taskboard_ui_prepare_purge", input); }
  prepareEmptyRecycleBin() { return this.call<{ selectionId: string; confirmationToken: string; impact: import("../api/types.js").ImpactSummary }>("taskboard_ui_prepare_empty_recycle_bin"); }
  confirmPurge(input: { selectionId: string; confirmationToken: string }) { return this.call<TaskboardSnapshot>("taskboard_ui_confirm_purge", input); }
  addAttachment(input: { taskId: string }) { return this.call<TaskDetailSnapshot | { cancelled: true }>("taskboard_ui_add_attachment", input); }
  createCustomColumn(input: { projectId: string; name: string; idempotencyKey: string }) { return this.call<TaskboardSnapshot>("taskboard_ui_create_custom_column", input); }
  updateColumn(input: { columnId: string; expectedVersion: number; name?: string; hidden?: boolean; wipLimit?: number | null }) { return this.call<TaskboardSnapshot>("taskboard_ui_update_column", input); }
  reorderColumn(input: { columnId: string; expectedVersion: number; targetPosition: number }) { return this.call<TaskboardSnapshot>("taskboard_ui_reorder_column", input); }
  bindProject(_input: { displayName?: string; idempotencyKey: string }): Promise<TaskboardSnapshot | { cancelled: true }> { return Promise.reject(new Error("BROWSER_OPERATION_UNSUPPORTED")); }
  createTask(_input: BrowserCreateTaskInput): Promise<TaskboardSnapshot> { return Promise.reject(new Error("BROWSER_OPERATION_UNSUPPORTED")); }
  updateTask(_input: UpdateTaskInput): Promise<TaskboardSnapshot> { return Promise.reject(new Error("BROWSER_OPERATION_UNSUPPORTED")); }
}
