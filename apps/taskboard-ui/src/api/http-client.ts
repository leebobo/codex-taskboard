import { subscribeToInvalidations, type EventSourceFactory } from "./event-stream.js";
import type { BoardTask, BrowserCreateTaskInput, ImpactSummary, ImportPreview, ImportSummary, Invalidation, SearchResult, TaskDetailSnapshot, TaskboardApi, TaskboardSnapshot, UpdateTaskInput } from "./types.js";

interface ApiSuccess<T> { ok: true; data: T }
interface ApiFailure { ok: false; error?: { code?: string; message?: string; details?: Record<string, unknown> }; correlationId?: string }

export class TaskboardHttpError extends Error {
  constructor(message: string, readonly code: string, readonly status: number, readonly details?: Record<string, unknown>, readonly correlationId?: string) {
    super(message); this.name = "TaskboardHttpError";
  }
}

export interface TaskboardHttpClientOptions { fetch?: typeof fetch; EventSource?: EventSourceFactory; heartbeatIntervalMs?: number }

const segment = (value: string) => encodeURIComponent(value);
const withQuery = (path: string, name: string, value?: string) => value ? `${path}?${name}=${encodeURIComponent(value)}` : path;
const success = <T>(value: unknown): value is ApiSuccess<T> => value !== null && typeof value === "object" && (value as { ok?: unknown }).ok === true && "data" in value;
const withoutTaskId = <T extends { taskId: string }>(input: T): Omit<T, "taskId"> => {
  const { taskId: _taskId, ...body } = input;
  return body;
};

export class TaskboardHttpClient implements TaskboardApi {
  private readonly fetcher: typeof fetch;
  private readonly eventSource?: EventSourceFactory;
  private readonly heartbeatIntervalMs: number;
  private csrfToken?: string;
  private session?: Promise<void>;
  private heartbeatTimer?: ReturnType<typeof setInterval>;
  private unsubscribe?: () => void;
  private subscriptionGeneration = 0;
  private streamConnected = false;
  private visibilityListener?: () => void;

  constructor(options: TaskboardHttpClientOptions = {}) {
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
    this.eventSource = options.EventSource;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 30_000;
  }

  async connect(): Promise<void> {
    await this.loadSession();
    if (typeof document !== "undefined" && !this.visibilityListener) {
      this.visibilityListener = () => this.updateHeartbeat();
      document.addEventListener("visibilitychange", this.visibilityListener);
    }
    this.updateHeartbeat();
  }

  disconnect(): void {
    this.unsubscribe?.(); this.unsubscribe = undefined;
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = undefined;
    if (typeof document !== "undefined" && this.visibilityListener) document.removeEventListener("visibilitychange", this.visibilityListener);
    this.visibilityListener = undefined;
  }

  subscribe(listener: (event: Invalidation) => void, onConnectionChange?: (connected: boolean) => void): () => void {
    this.unsubscribe?.();
    const generation = ++this.subscriptionGeneration;
    const change = (connected: boolean) => {
      if (generation !== this.subscriptionGeneration) return;
      this.streamConnected = connected;
      this.updateHeartbeat();
      onConnectionChange?.(connected);
    };
    const constructor = this.eventSource ?? (typeof EventSource === "undefined" ? undefined : EventSource);
    if (!constructor) {
      change(false);
      const cleanup = () => {
        if (generation !== this.subscriptionGeneration) return;
        this.subscriptionGeneration += 1;
        this.streamConnected = false;
        this.updateHeartbeat();
        if (this.unsubscribe === cleanup) this.unsubscribe = undefined;
      };
      this.unsubscribe = cleanup;
      return cleanup;
    }
    const close = subscribeToInvalidations(listener, change, constructor);
    let closed = false;
    const cleanup = () => {
      if (!closed) { closed = true; close(); }
      if (generation !== this.subscriptionGeneration) return;
      this.subscriptionGeneration += 1;
      this.streamConnected = false;
      this.updateHeartbeat();
      if (this.unsubscribe === cleanup) this.unsubscribe = undefined;
    };
    this.unsubscribe = cleanup;
    return cleanup;
  }

  snapshot(projectId?: string) { return this.request<TaskboardSnapshot>(withQuery("/api/v1/board", "projectId", projectId)); }
  detail(taskId: string) { return this.request<TaskDetailSnapshot>(`/api/v1/tasks/${segment(taskId)}`); }
  search(query: string) { return this.request<SearchResult[]>(withQuery("/api/v1/search", "query", query)); }
  recycleBin() { return this.request<BoardTask[]>("/api/v1/recycle-bin"); }
  async bindProject(input: { displayName?: string; idempotencyKey: string }): Promise<TaskboardSnapshot | { cancelled: true }> { const result = await this.mutate<{ cancelled: true } | { project: { id: string } }>("/api/v1/projects/bind", input); return "cancelled" in result ? result : this.snapshot(result.project.id); }
  async createTask(input: BrowserCreateTaskInput) {
    const result = await this.mutate<{ project: { id: string } }>("/api/v1/tasks", input);
    return this.snapshot(result.project.id);
  }
  async updateTask(input: UpdateTaskInput) { const result = await this.mutate<{ task: { projectId: string } }>(`/api/v1/tasks/${segment(input.taskId)}`, { expectedVersion: input.expectedVersion, patch: input.patch }, "PATCH"); return this.snapshot(result.task.projectId); }
  moveTask(input: { taskId: string; targetColumnId: string; expectedVersion: number; targetPosition?: number }) { return this.mutate<TaskboardSnapshot>(`/api/v1/tasks/${segment(input.taskId)}/move`, withoutTaskId(input)); }
  moveTasks(input: { tasks: Array<{ taskId: string; expectedVersion: number }>; targetColumnId: string }) { return this.mutate<TaskboardSnapshot>("/api/v1/tasks/move-batch", input); }
  acceptReview(input: { taskId: string; expectedVersion: number; note: string; confirmationToken: string }) { return this.mutate<TaskboardSnapshot>(`/api/v1/tasks/${segment(input.taskId)}/review/accept`, withoutTaskId(input)); }
  rejectReview(input: { taskId: string; expectedVersion: number; reason: string }) { return this.mutate<TaskboardSnapshot>(`/api/v1/tasks/${segment(input.taskId)}/review/reject`, withoutTaskId(input)); }
  duplicateTask(input: { taskId: string; mode: "copy" | "subtask"; idempotencyKey: string }) { return this.mutate<TaskboardSnapshot>(`/api/v1/tasks/${segment(input.taskId)}/duplicate`, withoutTaskId(input)); }
  markRead(input: { taskIds: string[] }) { return this.mutate<TaskboardSnapshot>("/api/v1/tasks/mark-read", input); }
  archiveTasks(input: { tasks: Array<{ taskId: string; expectedVersion: number }>; archived?: boolean }) { return this.mutate<TaskboardSnapshot>("/api/v1/tasks/archive", input); }
  exportBackup() { return this.mutate<{ fileName: string } | { cancelled: true }>("/api/v1/backups/export", {}); }
  prepareImport() { return this.mutate<ImportPreview | { cancelled: true }>("/api/v1/backups/import/prepare", {}); }
  confirmImport(input: { selectionId: string; confirmationToken: string }) { return this.mutate<ImportSummary>("/api/v1/backups/import/confirm", input); }
  softDelete(input: { taskId: string; expectedVersion: number }) { return this.mutate<TaskboardSnapshot>(`/api/v1/tasks/${segment(input.taskId)}/delete`, withoutTaskId(input)); }
  restoreTask(input: { taskId: string; expectedVersion: number }) { return this.mutate<TaskboardSnapshot>(`/api/v1/tasks/${segment(input.taskId)}/restore`, withoutTaskId(input)); }
  preparePurge(input: { taskId: string }) { return this.mutate<{ selectionId: string; confirmationToken: string; impact: ImpactSummary }>(`/api/v1/tasks/${segment(input.taskId)}/purge/prepare`, {}); }
  prepareEmptyRecycleBin() { return this.mutate<{ selectionId: string; confirmationToken: string; impact: ImpactSummary }>("/api/v1/recycle-bin/purge/prepare", {}); }
  confirmPurge(input: { selectionId: string; confirmationToken: string }) { return this.mutate<TaskboardSnapshot>("/api/v1/purge/confirm", input); }
  addAttachment(input: { taskId: string }) { return this.mutate<TaskDetailSnapshot | { cancelled: true }>(`/api/v1/tasks/${segment(input.taskId)}/attachments`, {}); }
  createCustomColumn(input: { projectId: string; name: string; idempotencyKey: string }) { return this.mutate<TaskboardSnapshot>("/api/v1/columns", input); }
  updateColumn(input: { columnId: string; expectedVersion: number; name?: string; hidden?: boolean; wipLimit?: number | null }) { const { columnId, ...body } = input; return this.mutate<TaskboardSnapshot>(`/api/v1/columns/${segment(columnId)}`, body, "PATCH"); }
  reorderColumn(input: { columnId: string; expectedVersion: number; targetPosition: number }) { const { columnId, ...body } = input; return this.mutate<TaskboardSnapshot>(`/api/v1/columns/${segment(columnId)}/reorder`, body); }

  private async loadSession(): Promise<void> {
    if (!this.session) this.session = this.request<{ csrfToken: string }>("/api/v1/session").then((value) => { this.csrfToken = value.csrfToken; }).catch((error) => { this.session = undefined; throw error; });
    return this.session;
  }
  private async mutate<T>(path: string, body: unknown, method = "POST"): Promise<T> { await this.loadSession(); return this.request<T>(path, { method, body, csrf: true }); }
  private async request<T>(path: string, options: { method?: string; body?: unknown; csrf?: boolean } = {}): Promise<T> {
    const response = await this.fetcher(path, { method: options.method ?? "GET", credentials: "same-origin", headers: options.body === undefined ? undefined : { "content-type": "application/json", ...(options.csrf && this.csrfToken ? { "x-taskboard-csrf": this.csrfToken } : {}) }, ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }) });
    let envelope: unknown;
    try { envelope = await response.json(); } catch { throw new TaskboardHttpError("Taskboard server returned an invalid JSON response.", "INVALID_RESPONSE", response.status); }
    if (!response.ok || !success<T>(envelope)) { const error = envelope as ApiFailure; throw new TaskboardHttpError(error?.error?.message ?? `Taskboard request failed with status ${response.status}.`, error?.error?.code ?? "HTTP_ERROR", response.status, error?.error?.details, error?.correlationId); }
    return envelope.data;
  }
  private updateHeartbeat(): void {
    const needed = typeof document === "undefined" || document.visibilityState !== "hidden" || this.streamConnected;
    if (needed && !this.heartbeatTimer) { this.heartbeatTimer = setInterval(() => { void this.mutate("/api/v1/session/heartbeat", {}).catch(() => undefined); }, this.heartbeatIntervalMs); }
    if (!needed && this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = undefined; }
  }
}
