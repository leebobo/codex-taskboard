import { Bell, Menu, MoreHorizontal, Plus, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { BackupDialog } from "../components/BackupDialog.js";
import { BatchToolbar } from "../components/BatchToolbar.js";
import { Board } from "../components/Board.js";
import { ConfirmationDialog } from "../components/ConfirmationDialog.js";
import { EMPTY_FILTERS, FilterBar, filterBoardTasks, type BoardFilters } from "../components/FilterBar.js";
import { Navigation, type ViewName } from "../components/Navigation.js";
import { RecycleBinView } from "../components/RecycleBinView.js";
import { SearchView } from "../components/SearchView.js";
import { SettingsView } from "../components/SettingsView.js";
import { editorLines, TaskInspector, type InspectorMode } from "../components/TaskInspector.js";
import type { TaskEditorValue } from "../components/TaskEditor.js";
import { UnreadControls } from "../components/UnreadControls.js";
import type { BoardColumn, BoardTask, ImpactSummary, SearchResult, TaskboardApi, TaskboardSnapshot } from "../api/types.js";
import { useTaskboardStore } from "../state/store.js";
import { ViewRequestCoordinator } from "./view-request-coordinator.js";

interface ConfirmationState {
  kind: "archive" | "delete" | "purge";
  selectionId?: string;
  tasks?: BoardTask[];
  confirmationToken: string;
  impact: ImpactSummary;
}

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => typeof window.matchMedia === "function" && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}

export function App({ initialState, api }: { initialState: TaskboardSnapshot; api?: TaskboardApi }) {
  const store = useTaskboardStore(initialState);
  const [view, setView] = useState<ViewName>("board");
  const [filters, setFilters] = useState<BoardFilters>(EMPTY_FILTERS);
  const [backupOpen, setBackupOpen] = useState(false);
  const [deletedTasks, setDeletedTasks] = useState<BoardTask[]>([]);
  const [checkedTaskIds, setCheckedTaskIds] = useState<Set<string>>(new Set());
  const [batchTarget, setBatchTarget] = useState("");
  const [confirmation, setConfirmation] = useState<ConfirmationState | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [sseDisconnected, setSseDisconnected] = useState(false);
  const [inspectorMode, setInspectorMode] = useState<InspectorMode>(initialState.selectedTask ? "detail" : "closed");
  const [navigationOpen, setNavigationOpen] = useState(false);
  const narrowNavigation = useMediaQuery("(max-width: 899px)");
  const pendingRefresh = useRef<{ preserveError: boolean } | null>(null);
  const sseDebounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refreshState = useRef(store);
  refreshState.current = store;
  const requestOwner = useRef<ViewRequestCoordinator | null>(null);
  const pendingCreate = useRef<symbol | null>(null);
  const ownedApi = useRef(api);
  if (!requestOwner.current) {
    requestOwner.current = new ViewRequestCoordinator(store.snapshot.selectedProjectId, store.selectedTaskId);
  }
  if (ownedApi.current !== api) {
    requestOwner.current.replaceApi(store.snapshot.selectedProjectId, store.selectedTaskId);
    pendingRefresh.current = null;
    ownedApi.current = api;
  }

  const selectedProject = store.snapshot.projects.find((project) => project.id === store.snapshot.selectedProjectId);
  const visibleTasks = useMemo(() => filterBoardTasks(store.snapshot.tasks, filters), [store.snapshot.tasks, filters]);
  const selectedTask = store.snapshot.tasks.find((task) => task.id === store.selectedTaskId);
  const selectedTasks = store.snapshot.tasks.filter((task) => checkedTaskIds.has(task.id));
  const visibleColumns = store.snapshot.columns.filter((column) => !column.hidden);
  const visibleUnreadCount = visibleTasks.reduce((count, task) => count + task.unreadKinds.length, 0);
  const globalUnreadCount = store.snapshot.projects.reduce((count, project) => count + project.unreadCount, 0);

  const clearSelectedTask = useCallback(() => {
    requestOwner.current!.clearDetail();
    refreshState.current.setSnapshot((current) => ({ ...current, selectedTask: null }));
    refreshState.current.setSelectedTaskId(null);
  }, []);

  function consumeSseDebounce() {
    if (sseDebounce.current !== undefined) clearTimeout(sseDebounce.current);
    sseDebounce.current = undefined;
  }

  const queuePendingRefresh = useCallback((preserveError: boolean) => {
    pendingRefresh.current = {
      preserveError: preserveError || pendingRefresh.current?.preserveError === true,
    };
  }, []);

  const flushPendingRefresh = useCallback(async () => {
    const pending = pendingRefresh.current;
    if (!pending || !api || document.visibilityState === "hidden") return;
    consumeSseDebounce();
    const decision = requestOwner.current!.requestRefresh();
    if (decision.status === "queued") return;
    pendingRefresh.current = null;
    const { preserveError } = pending;
    const { ticket } = decision;
    try {
      const next = await api.snapshot(ticket.projectId ?? undefined);
      if (!requestOwner.current!.owns(ticket)) return;
      if (next.selectedProjectId !== ticket.projectId) {
        if (!preserveError) refreshState.current.setError(`Expected project ${ticket.projectId ?? "none"} but received ${next.selectedProjectId ?? "none"}.`);
        return;
      }
      const selectedStillExists = Boolean(ticket.taskId && next.tasks.some((task) => task.id === ticket.taskId));
      const detail = selectedStillExists && ticket.taskId ? await api.detail(ticket.taskId) : null;
      if (!requestOwner.current!.owns(ticket)) return;
      if (detail && detail.taskId !== ticket.taskId) {
        if (!preserveError) refreshState.current.setError(`Expected task ${ticket.taskId ?? "none"} but received ${detail.taskId ?? "none"}.`);
        return;
      }
      refreshState.current.setSnapshot({ ...next, selectedTask: detail });
      if (!selectedStillExists) { clearSelectedTask(); setInspectorMode("closed"); }
      if (!preserveError) refreshState.current.setError(null);
    } catch (error) {
      if (!requestOwner.current!.owns(ticket)) return;
      if (!preserveError) refreshState.current.setError(error instanceof Error ? error.message : String(error));
    }
  }, [api, clearSelectedTask]);

  const refreshFromServer = useCallback((preserveError = false) => {
    queuePendingRefresh(preserveError);
    return flushPendingRefresh();
  }, [flushPendingRefresh, queuePendingRefresh]);

  const flushNavigationFollowUp = useCallback((queuedRefresh: boolean, preserveError: boolean) => {
    if (!queuedRefresh && pendingRefresh.current === null && sseDebounce.current === undefined) return;
    consumeSseDebounce();
    pendingRefresh.current = { preserveError };
    void flushPendingRefresh();
  }, [flushPendingRefresh]);

  const refreshProject = useCallback(async (projectId: string) => {
    if (!api) return;
    const ticket = requestOwner.current!.beginNavigation(projectId, null);
    try {
      const next = await api.snapshot(projectId);
      const settled = requestOwner.current!.settleNavigation(ticket, { ok: true, projectId: next.selectedProjectId });
      if (settled.status === "stale") return;
      if (settled.status === "commit") {
        refreshState.current.setSnapshot(next);
        refreshState.current.setError(null);
      } else if (settled.status === "protocol-error") {
        refreshState.current.setError(`Expected project ${settled.expectedProjectId} but received ${settled.actualProjectId ?? "none"}.`);
      }
      flushNavigationFollowUp(settled.queuedRefresh, settled.status !== "commit");
    } catch (error) {
      const settled = requestOwner.current!.settleNavigation(ticket, { ok: false });
      if (settled.status === "stale") return;
      refreshState.current.setError(error instanceof Error ? error.message : String(error));
      flushNavigationFollowUp(settled.queuedRefresh, true);
    }
  }, [api, flushNavigationFollowUp]);

  useEffect(() => () => {
    requestOwner.current?.invalidate();
    pendingRefresh.current = null;
    consumeSseDebounce();
  }, []);

  useEffect(() => {
    setSseConnected(false);
    if (!api?.subscribe) return;
    let active = true;
    const scheduleRefresh = () => {
      if (!active) return;
      queuePendingRefresh(false);
      if (document.visibilityState === "hidden" || sseDebounce.current !== undefined) return;
      sseDebounce.current = setTimeout(() => { sseDebounce.current = undefined; void flushPendingRefresh(); }, 50);
    };
    const unsubscribe = api.subscribe(
      scheduleRefresh,
      (connected) => {
        if (!active) return;
        setSseConnected(connected);
        setSseDisconnected(!connected);
      },
    );
    return () => {
      active = false;
      consumeSseDebounce();
      unsubscribe();
    };
  }, [api, flushPendingRefresh, queuePendingRefresh]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== "hidden") void flushPendingRefresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [flushPendingRefresh]);

  useEffect(() => {
    if (!api || sseConnected) return;
    const fallback = window.setInterval(() => void refreshFromServer(), 30_000);
    return () => window.clearInterval(fallback);
  }, [api, refreshFromServer, sseConnected]);

  function reportError(error: unknown) {
    store.setError(error instanceof Error ? error.message : String(error));
  }

  function applySnapshot(next: TaskboardSnapshot, preserveDetail = true) {
    store.setSnapshot((current) => ({
      ...next,
      selectedTask: preserveDetail && current.selectedTask && next.tasks.some((task) => task.id === current.selectedTask?.taskId)
        ? current.selectedTask
        : null
    }));
    store.setError(null);
  }

  const selectTask = useCallback(async (id: string) => {
    const ticket = requestOwner.current!.beginDetail(id);
    if (!ticket) return;
    pendingCreate.current = null;
    setInspectorMode("detail");
    refreshState.current.setSelectedTaskId(id);
    if (!api) {
      refreshState.current.setSnapshot((current) => ({
        ...current,
        selectedTask: current.selectedTask?.taskId === id
          ? current.selectedTask
          : { taskId: id, sessions: [], comments: [], executionResults: [], auditEvents: [], subtasks: [] }
      }));
      return;
    }
    try {
      const detail = await api.detail(id);
      if (!requestOwner.current!.owns(ticket)) return;
      if (detail.taskId !== id) throw new Error(`Expected task ${id} but received ${detail.taskId}.`);
      refreshState.current.setSnapshot((current) => ({ ...current, selectedTask: detail }));
      refreshState.current.setError(null);
    } catch (error) {
      if (!requestOwner.current!.owns(ticket)) return;
      reportError(error);
      clearSelectedTask();
      setInspectorMode("closed");
    }
  }, [api, clearSelectedTask]);

  const selectSearchResult = useCallback(async (result: SearchResult) => {
    setView("board");
    if (!api) {
      await selectTask(result.taskId);
      return;
    }
    const ticket = requestOwner.current!.beginNavigation(result.projectId, result.taskId);
    setInspectorMode("detail");
    refreshState.current.setSelectedTaskId(result.taskId);
    try {
      const [snapshot, detail] = await Promise.all([api.snapshot(result.projectId), api.detail(result.taskId)]);
      const projectMatches = snapshot.selectedProjectId === result.projectId;
      const detailMatches = detail.taskId === result.taskId;
      const settled = requestOwner.current!.settleNavigation(
        ticket,
        projectMatches && detailMatches ? { ok: true, projectId: snapshot.selectedProjectId } : { ok: false },
      );
      if (settled.status === "stale") return;
      if (settled.status === "commit") {
        refreshState.current.setSnapshot({ ...snapshot, selectedTask: settled.taskId ? detail : null });
        refreshState.current.setError(null);
      } else {
        refreshState.current.setError(projectMatches
          ? `Expected task ${result.taskId} but received ${detail.taskId}.`
          : `Expected project ${result.projectId} but received ${snapshot.selectedProjectId ?? "none"}.`);
        clearSelectedTask();
        setInspectorMode("closed");
      }
      flushNavigationFollowUp(settled.queuedRefresh, settled.status !== "commit");
    } catch (error) {
      const settled = requestOwner.current!.settleNavigation(ticket, { ok: false });
      if (settled.status === "stale") return;
      reportError(error);
      clearSelectedTask();
      setInspectorMode("closed");
      flushNavigationFollowUp(settled.queuedRefresh, true);
    }
  }, [api, clearSelectedTask, flushNavigationFollowUp, selectTask]);

  async function move(task: BoardTask, target: BoardColumn, targetPosition?: number) {
    if (!api) return;
    try {
      applySnapshot(await api.moveTask({ taskId: task.id, targetColumnId: target.id, targetPosition, expectedVersion: task.version }));
    } catch (error) { reportError(error); }
  }

  async function moveSelected() {
    if (!api || !batchTarget || selectedTasks.length === 0) return;
    try {
      applySnapshot(await api.moveTasks({ tasks: selectedTasks.map((task) => ({ taskId: task.id, expectedVersion: task.version })), targetColumnId: batchTarget }));
      setCheckedTaskIds(new Set());
      setBatchTarget("");
    } catch (error) { reportError(error); }
  }

  async function markRead(tasks: BoardTask[]) {
    if (!api) return;
    const taskIds = tasks.filter((task) => task.unreadKinds.length > 0).map((task) => task.id);
    if (taskIds.length === 0) return;
    try {
      applySnapshot(await api.markRead({ taskIds }));
      setCheckedTaskIds(new Set());
    } catch (error) { reportError(error); }
  }

  function prepareArchive() {
    if (selectedTasks.length === 0) return;
    const token = `ARCHIVE ${selectedTasks.length}`;
    setConfirmation({
      kind: "archive",
      tasks: selectedTasks,
      confirmationToken: token,
      impact: {
        summary: `归档 ${selectedTasks.length} 个任务。任务仍保留在本地，可通过“已归档”筛选查看。`,
        paths: [],
        branches: selectedTasks.flatMap((task) => task.branch ? [task.branch] : []),
        worktrees: selectedTasks.flatMap((task) => task.worktreePath ? [task.worktreePath] : []),
        taskCount: selectedTasks.length,
        irreversible: false
      }
    });
  }

  async function unarchiveSelected() {
    if (!api || selectedTasks.length === 0) return;
    try {
      applySnapshot(await api.archiveTasks({ tasks: selectedTasks.map((task) => ({ taskId: task.id, expectedVersion: task.version })), archived: false }));
      setCheckedTaskIds(new Set());
    } catch (error) { reportError(error); }
  }

  async function createColumn(name: string) {
    if (!api || !store.snapshot.selectedProjectId) return;
    try { applySnapshot(await api.createCustomColumn({ projectId: store.snapshot.selectedProjectId, name, idempotencyKey: crypto.randomUUID() }), false); }
    catch (error) { reportError(error); }
  }

  async function updateColumn(column: BoardColumn, patch: { name?: string; hidden?: boolean; wipLimit?: number | null }) {
    if (!api) return;
    try { applySnapshot(await api.updateColumn({ columnId: column.id, expectedVersion: column.version ?? 1, ...patch }), false); }
    catch (error) { reportError(error); }
  }

  async function reorderColumn(column: BoardColumn, targetPosition: number) {
    if (!api) return;
    try { applySnapshot(await api.reorderColumn({ columnId: column.id, expectedVersion: column.version ?? 1, targetPosition }), false); }
    catch (error) { reportError(error); }
  }

  function prepareDelete(task: BoardTask) {
    setConfirmation({
      kind: "delete",
      tasks: [task],
      confirmationToken: `RECYCLE ${task.key}`,
      impact: {
        summary: `将 ${task.key} 移至插件回收站。任务数据可恢复，源码、分支和工作树不会被删除。`,
        paths: [],
        branches: task.branch ? [task.branch] : [],
        worktrees: task.worktreePath ? [task.worktreePath] : [],
        taskCount: 1,
        irreversible: false
      }
    });
  }

  async function confirmAction() {
    if (!api || !confirmation) return;
    try {
      if (confirmation.kind === "archive" && confirmation.tasks) {
        applySnapshot(await api.archiveTasks({ tasks: confirmation.tasks.map((task) => ({ taskId: task.id, expectedVersion: task.version })) }));
        setCheckedTaskIds(new Set());
      } else if (confirmation.kind === "delete" && confirmation.tasks?.[0]) {
        const task = confirmation.tasks[0];
        applySnapshot(await api.softDelete({ taskId: task.id, expectedVersion: task.version }), false);
        clearSelectedTask();
        setInspectorMode("closed");
      } else if (confirmation.kind === "purge" && confirmation.selectionId) {
        applySnapshot(await api.confirmPurge({ selectionId: confirmation.selectionId, confirmationToken: confirmation.confirmationToken }), false);
        setDeletedTasks(await api.recycleBin());
      }
      setConfirmation(null);
    } catch (error) { reportError(error); }
  }

  function closeInspector() {
    pendingCreate.current = null;
    clearSelectedTask();
    setInspectorMode("closed");
  }

  function openCreateInspector() {
    clearSelectedTask();
    setInspectorMode("create");
  }

  async function createTask(value: TaskEditorValue) {
    if (!api || !store.snapshot.selectedProjectId) throw new Error("Select a project before creating a task.");
    const mutationApi = api;
    const projectId = store.snapshot.selectedProjectId;
    const createTicket = Symbol("create-task");
    pendingCreate.current = createTicket;
    const lines = editorLines(value);
    const next = await mutationApi.createTask({
      projectId,
      title: value.title.trim(),
      description: value.description.trim(),
      priority: value.priority,
      ...lines,
      dueDate: value.dueDate ? new Date(`${value.dueDate}T00:00:00.000Z`).toISOString() : null,
      parentTaskId: value.parentTaskId || null,
      sourceTaskId: value.sourceTaskId || null,
      executionMode: value.executionMode,
      idempotencyKey: crypto.randomUUID(),
    });
    if (pendingCreate.current !== createTicket || ownedApi.current !== mutationApi || refreshState.current.snapshot.selectedProjectId !== projectId) return;
    pendingCreate.current = null;
    applySnapshot(next, false);
    setInspectorMode("closed");
  }

  async function updateTask(task: BoardTask, value: TaskEditorValue) {
    if (!api) throw new Error("Task editing is unavailable.");
    const mutationApi = api;
    const lines = editorLines(value);
    const next = await mutationApi.updateTask({
      taskId: task.id,
      expectedVersion: task.version,
      patch: {
        title: value.title.trim(),
        description: value.description.trim(),
        priority: value.priority,
        ...lines,
        dueDate: value.dueDate ? new Date(`${value.dueDate}T00:00:00.000Z`).toISOString() : null,
      },
    });
    const currentTask = refreshState.current.snapshot.tasks.find((item) => item.id === task.id);
    if (ownedApi.current !== mutationApi || refreshState.current.selectedTaskId !== task.id || currentTask?.version !== task.version) return;
    applySnapshot(next);
  }

  function selectBoundProject(snapshot: TaskboardSnapshot) {
    const projectId = snapshot.selectedProjectId;
    if (!projectId) return;
    setView("board");
    setFilters(EMPTY_FILTERS);
    setCheckedTaskIds(new Set());
    closeInspector();
    void refreshProject(projectId);
  }

  const onSearch = useCallback((query: string) => api?.search(query) ?? Promise.resolve([]), [api]);

  return <div className="app-shell">
    <Navigation
      projects={store.snapshot.projects}
      selectedProjectId={store.snapshot.selectedProjectId}
      serviceStatus={store.snapshot.service.status}
      api={api}
      view={view}
      open={navigationOpen}
      narrow={narrowNavigation}
      onClose={() => setNavigationOpen(false)}
      onBound={selectBoundProject}
      onError={reportError}
      onProject={(id) => {
        setView("board"); setFilters(EMPTY_FILTERS); setCheckedTaskIds(new Set()); closeInspector(); setNavigationOpen(false);
        void refreshProject(id);
      }}
      onView={(next) => {
        setView(next);
        setNavigationOpen(false);
        if (next !== "board") closeInspector();
        if (next === "recycle" && api) void api.recycleBin().then(setDeletedTasks).catch(reportError);
      }}
    />
    <main>
      <header className="topbar" aria-label="Workspace toolbar">
        <button className="icon-button navigation-toggle" aria-label="Open project navigation" aria-controls="project-navigation" aria-expanded={navigationOpen} title="Project navigation" onClick={() => setNavigationOpen((current) => !current)}><Menu size={18} /></button>
        <div><h1>{view === "board" ? selectedProject?.name ?? "任务看板" : view === "search" ? "全局搜索" : view === "settings" ? "设置" : "回收站"}</h1>{view === "board" && <span>{selectedProject?.type === "git" ? "Git 项目" : "普通目录"}</span>}</div>
        <div className="topbar-actions">
          {view === "board" && <button className="new-task-button" disabled={!api || !selectedProject} onClick={openCreateInspector}><Plus size={16} aria-hidden="true" />New task</button>}
          <button className="icon-button" aria-label="刷新" title="刷新" onClick={() => void refreshFromServer()}><RefreshCw size={17} /></button>
          <button className="icon-button" aria-label="搜索" title="搜索" onClick={() => { closeInspector(); setView("search"); }}><Search size={17} /></button>
          <button className="icon-button" aria-label={`${globalUnreadCount} 条未读提醒`} title="未读提醒" onClick={() => { setView("board"); setFilters({ ...EMPTY_FILTERS, unreadOnly: true }); }}><Bell size={17} />{globalUnreadCount > 0 && <i>{globalUnreadCount}</i>}</button>
          <button className="icon-button" aria-label="更多" title="更多"><MoreHorizontal size={18} /></button>
        </div>
      </header>
      {sseDisconnected && <div className="service-error" role="alert"><strong>Live updates disconnected</strong><span>Retrying with periodic refresh.</span></div>}
      {store.error && <div className="service-error" role="alert"><strong>操作未保存</strong><span>{store.error}</span><button onClick={() => store.setError(null)}>关闭</button></div>}
      {view === "board" && <>
        <div className="board-toolbar">
          <FilterBar value={filters} tasks={store.snapshot.tasks} columns={store.snapshot.columns} onChange={(value) => { setFilters(value); setCheckedTaskIds(new Set()); }} />
          <UnreadControls count={visibleUnreadCount} onMarkVisibleRead={() => void markRead(visibleTasks)} />
        </div>
        <BatchToolbar count={selectedTasks.length} columns={visibleColumns} target={batchTarget} archivedView={filters.archivedOnly} onTarget={setBatchTarget} onMove={() => void moveSelected()} onRead={() => void markRead(selectedTasks)} onArchive={() => filters.archivedOnly ? void unarchiveSelected() : prepareArchive()} onClear={() => setCheckedTaskIds(new Set())} />
        <Board
          columns={visibleColumns}
          tasks={visibleTasks}
          selectedTaskId={store.selectedTaskId}
          checkedTaskIds={checkedTaskIds}
          onCheck={(id, checked) => setCheckedTaskIds((current) => { const next = new Set(current); if (checked) next.add(id); else next.delete(id); return next; })}
          onSelect={(id) => void selectTask(id)}
          onMove={(task, target, position) => void move(task, target, position)}
        />
      </>}
      {view === "search" && <SearchView onSearch={onSearch} onSelect={(result) => void selectSearchResult(result)} />}
      {view === "settings" && <SettingsView
        storagePath={store.snapshot.service.storagePath}
        columns={store.snapshot.columns}
        projectName={selectedProject?.name}
        onBackup={() => setBackupOpen(true)}
        onRestore={() => setBackupOpen(true)}
        onCreateColumn={(name) => void createColumn(name)}
        onUpdateColumn={(column, patch) => void updateColumn(column, patch)}
        onReorderColumn={(column, position) => void reorderColumn(column, position)}
      />}
      {view === "recycle" && <RecycleBinView
        tasks={api ? deletedTasks : store.snapshot.tasks}
        onRestore={(task) => api && void api.restoreTask({ taskId: task.id, expectedVersion: task.version }).then((snapshot) => { applySnapshot(snapshot, false); setDeletedTasks((items) => items.filter((item) => item.id !== task.id)); }).catch(reportError)}
        onPurge={(task) => api && void api.preparePurge({ taskId: task.id }).then((prepared) => setConfirmation({ kind: "purge", ...prepared })).catch(reportError)}
        onEmpty={() => api && void api.prepareEmptyRecycleBin().then((prepared) => setConfirmation({ kind: "purge", ...prepared })).catch(reportError)}
      />}
    </main>
    <TaskInspector
      mode={view === "board" ? inspectorMode : "closed"}
      task={selectedTask}
      detail={store.snapshot.selectedTask}
      tasks={store.snapshot.tasks.filter((task) => task.projectId === store.snapshot.selectedProjectId && !task.deletedAt)}
      defaultExecutionMode={selectedProject?.type === "git" ? "worktree" : "current_directory"}
      onClose={closeInspector}
      onCreate={createTask}
      onUpdate={updateTask}
      detailActions={selectedTask ? {
        onAccept: (note, confirmationToken) => api && void api.acceptReview({ taskId: selectedTask.id, expectedVersion: selectedTask.version, note, confirmationToken }).then((snapshot) => applySnapshot(snapshot)).catch(reportError),
        onReject: (reason) => api && void api.rejectReview({ taskId: selectedTask.id, expectedVersion: selectedTask.version, reason }).then((snapshot) => applySnapshot(snapshot)).catch(reportError),
        onCopy: () => api && void api.duplicateTask({ taskId: selectedTask.id, mode: "copy", idempotencyKey: crypto.randomUUID() }).then((snapshot) => applySnapshot(snapshot)).catch(reportError),
        onSubtask: () => api && void api.duplicateTask({ taskId: selectedTask.id, mode: "subtask", idempotencyKey: crypto.randomUUID() }).then((snapshot) => applySnapshot(snapshot)).catch(reportError),
        onDelete: () => prepareDelete(selectedTask),
        onMarkRead: () => void markRead([selectedTask]),
        onAddAttachment: () => api && void api.addAttachment({ taskId: selectedTask.id }).then((detail) => { if (!("cancelled" in detail)) store.setSnapshot((current) => ({ ...current, selectedTask: detail })); }).catch(reportError),
        onCopyText: (value) => { if (!navigator.clipboard) { store.setError("剪贴板不可用"); return; } void navigator.clipboard.writeText(value).catch(() => store.setError("无法写入剪贴板")); },
      } : undefined}
    />
    <BackupDialog open={backupOpen} onClose={() => setBackupOpen(false)} onExport={() => api?.exportBackup()} onPrepareImport={() => api?.prepareImport() ?? Promise.resolve({ cancelled: true as const })} onConfirmImport={(input) => api?.confirmImport(input) ?? Promise.resolve({ added: 0, skipped: 0, conflictCopies: 0, remappedRelationships: 0, attachmentFailures: [] })} />
    {confirmation && <ConfirmationDialog
      open
      title={confirmation.kind === "archive" ? "归档所选任务" : confirmation.kind === "delete" ? "移至回收站" : "永久删除任务数据"}
      confirmLabel={confirmation.kind === "archive" ? "确认归档" : confirmation.kind === "delete" ? "确认移至回收站" : "确认永久删除"}
      impact={confirmation.impact}
      confirmationToken={confirmation.confirmationToken}
      onCancel={() => setConfirmation(null)}
      onConfirm={() => void confirmAction()}
    />}
  </div>;
}
