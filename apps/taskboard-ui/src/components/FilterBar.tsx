import { Filter, X } from "lucide-react";
import type { BoardColumn, BoardTask, LifecycleState, Priority } from "../api/types.js";

export interface BoardFilters {
  unreadOnly: boolean;
  reviewOnly: boolean;
  blockedOnly: boolean;
  archivedOnly: boolean;
  lifecycleState: LifecycleState | "";
  columnId: string;
  priority: Priority | "";
  label: string;
  assignee: string;
  sessionState: string;
  due: "" | "overdue" | "week";
}

export const EMPTY_FILTERS: BoardFilters = {
  unreadOnly: false,
  reviewOnly: false,
  blockedOnly: false,
  archivedOnly: false,
  lifecycleState: "",
  columnId: "",
  priority: "",
  label: "",
  assignee: "",
  sessionState: "",
  due: "",
};

export interface FilterableTask {
  unreadKinds: unknown[];
  lifecycleState: BoardTask["lifecycleState"];
  blockedBy: string[];
  archived: boolean;
  priority: Priority;
  labels: string[];
  assignee?: string | null;
  sessionStates?: string[];
  dueDate?: string | null;
  deletedAt?: string | null;
  visualColumnId?: string;
  columnName?: string;
}

export function matchesTaskFilters(task: FilterableTask, filters: BoardFilters, now = new Date()): boolean {
  const weekEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  if (task.deletedAt) return false;
  if (filters.archivedOnly ? !task.archived : task.archived) return false;
  if (filters.lifecycleState && task.lifecycleState !== filters.lifecycleState) return false;
  if (filters.columnId && task.visualColumnId !== filters.columnId) return false;
  if (filters.unreadOnly && task.unreadKinds.length === 0) return false;
  if (filters.reviewOnly && task.lifecycleState !== "in_review") return false;
  if (filters.blockedOnly && task.blockedBy.length === 0) return false;
  if (filters.priority && task.priority !== filters.priority) return false;
  if (filters.label && !task.labels.includes(filters.label)) return false;
  if (filters.assignee && task.assignee !== filters.assignee) return false;
  if (filters.sessionState === "none" && (task.sessionStates?.length ?? 0) > 0) return false;
  if (filters.sessionState === "active" && !(task.sessionStates ?? []).includes("active")) return false;
  if (filters.sessionState === "waiting" && !(task.sessionStates ?? []).some((state) => state.startsWith("waiting"))) return false;
  if (filters.due) {
    if (!task.dueDate) return false;
    const dueDate = new Date(task.dueDate);
    if (filters.due === "overdue" && dueDate >= now) return false;
    if (filters.due === "week" && (dueDate < now || dueDate > weekEnd)) return false;
  }
  return true;
}

export function filterBoardTasks(tasks: BoardTask[], filters: BoardFilters, now = new Date()): BoardTask[] {
  return tasks.filter((task) => matchesTaskFilters(task, filters, now));
}

export function FilterBar({ value, tasks, columns = [], onChange }: {
  value: BoardFilters;
  tasks: Array<Pick<FilterableTask, "labels" | "assignee" | "visualColumnId" | "columnName">>;
  columns?: Array<Pick<BoardColumn, "id" | "name">>;
  onChange(value: BoardFilters): void;
}) {
  const labels = Array.from(new Set(tasks.flatMap((task) => task.labels))).sort();
  const assignees = Array.from(new Set(tasks.flatMap((task) => task.assignee ? [task.assignee] : []))).sort();
  const columnNames = new Map(columns.map((column) => [column.id, column.name]));
  for (const task of tasks) if (task.visualColumnId && task.columnName) columnNames.set(task.visualColumnId, task.columnName);
  const placements = Array.from(new Set(tasks.flatMap((task) => task.visualColumnId ? [task.visualColumnId] : [])))
    .map((id) => ({ id, name: columnNames.get(id) ?? id.split(":").at(-1) ?? id }))
    .sort((left, right) => left.name.localeCompare(right.name));
  const active = JSON.stringify(value) !== JSON.stringify(EMPTY_FILTERS);
  const set = <K extends keyof BoardFilters>(key: K, next: BoardFilters[K]) => onChange({ ...value, [key]: next });

  return <div className="filter-bar">
    <span><Filter size={15} />筛选</span>
    <label><input type="checkbox" checked={value.unreadOnly} onChange={(event) => set("unreadOnly", event.target.checked)} />仅未读</label>
    <label><input type="checkbox" checked={value.reviewOnly} onChange={(event) => set("reviewOnly", event.target.checked)} />待验收</label>
    <label><input type="checkbox" checked={value.blockedOnly} onChange={(event) => set("blockedOnly", event.target.checked)} />有阻塞</label>
    <label><input type="checkbox" checked={value.archivedOnly} onChange={(event) => set("archivedOnly", event.target.checked)} />已归档</label>
    <select aria-label="任务状态" value={value.lifecycleState} onChange={(event) => set("lifecycleState", event.target.value as BoardFilters["lifecycleState"])}><option value="">全部状态</option><option value="todo">待处理</option><option value="in_progress">进行中</option><option value="in_review">待验收</option><option value="done">已完成</option></select>
    <select aria-label="看板列" value={value.columnId} onChange={(event) => set("columnId", event.target.value)}><option value="">全部列</option>{placements.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
    <select aria-label="优先级" value={value.priority} onChange={(event) => set("priority", event.target.value as BoardFilters["priority"])}><option value="">全部优先级</option>{["urgent", "high", "medium", "low"].map((item) => <option key={item} value={item}>{item}</option>)}</select>
    <select aria-label="标签" value={value.label} onChange={(event) => set("label", event.target.value)}><option value="">全部标签</option>{labels.map((item) => <option key={item}>{item}</option>)}</select>
    <select aria-label="负责人" value={value.assignee} onChange={(event) => set("assignee", event.target.value)}><option value="">全部负责人</option>{assignees.map((item) => <option key={item}>{item}</option>)}</select>
    <select aria-label="会话状态" value={value.sessionState} onChange={(event) => set("sessionState", event.target.value)}><option value="">全部会话</option><option value="active">运行中</option><option value="waiting">等待中</option><option value="none">无会话</option></select>
    <select aria-label="到期时间" value={value.due} onChange={(event) => set("due", event.target.value as BoardFilters["due"])}><option value="">全部到期时间</option><option value="overdue">已逾期</option><option value="week">七天内</option></select>
    {active && <button className="icon-button" title="清除筛选" aria-label="清除筛选" onClick={() => onChange(EMPTY_FILTERS)}><X size={15} /></button>}
  </div>;
}
