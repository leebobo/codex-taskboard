import { useDraggable, useDroppable } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { Bell, CalendarClock, GitBranch, Link2, MessageSquareMore, Move, Users } from "lucide-react";
import type { BoardTask } from "../api/types.js";

const lifecycleLabels = { todo: "待处理", in_progress: "进行中", in_review: "待验收", done: "已完成" } as const;
const priorityLabels = { low: "低", medium: "中", high: "高", urgent: "紧急" } as const;

function sessionPresentation(task: BoardTask): { title: string; text: string } {
  const count = task.sessionIds.length;
  if (count === 0) return { title: "无关联会话", text: "0" };
  const states = task.sessionStates ?? [];
  const active = states.filter((state) => state === "active").length;
  const waiting = states.filter((state) => state.startsWith("waiting")).length;
  const failed = states.filter((state) => state === "failed").length;
  const complete = states.filter((state) => state === "complete").length;
  if (active > 0) return { title: `${count} 个关联会话，${active} 个运行中`, text: `${count} · ${active} 运行中` };
  if (waiting > 0) return { title: `${count} 个关联会话，${waiting} 个等待中`, text: `${count} · ${waiting} 等待中` };
  if (failed > 0) return { title: `${count} 个关联会话，${failed} 个失败`, text: `${count} · ${failed} 失败` };
  if (complete === count) return { title: `${count} 个关联会话，均已完成`, text: `${count} · 已完成` };
  return { title: `${count} 个关联会话，状态未知`, text: `${count} · 未知` };
}

export function TaskCard({ task, selected, checked, onCheck, onSelect, onOpenMove }: {
  task: BoardTask;
  selected: boolean;
  checked: boolean;
  onCheck(value: boolean): void;
  onSelect(): void;
  onOpenMove(): void;
}) {
  const drag = useDraggable({ id: task.id, data: { task } });
  const drop = useDroppable({ id: `task-target:${task.id}`, data: { task } });
  const setNode = (node: HTMLElement | null) => { drag.setNodeRef(node); drop.setNodeRef(node); };
  const sessions = sessionPresentation(task);

  return <article
    ref={setNode}
    style={{ transform: CSS.Translate.toString(drag.transform) }}
    className={`task-card ${selected ? "selected" : ""} ${checked ? "checked" : ""} ${drag.isDragging ? "dragging" : ""}`}
    data-task-id={task.id}
  >
    <input className="task-select" type="checkbox" aria-label={`选择任务 ${task.title}`} checked={checked} onChange={(event) => onCheck(event.target.checked)} />
    <button className="task-card-main" onClick={onSelect} aria-label={`打开任务 ${task.title}`}>
      <div className="task-card-top"><span className="task-key">{task.key}</span><span className={`priority ${task.priority}`}>{priorityLabels[task.priority]}</span></div>
      <h3>{task.title}</h3>
      <div className="task-card-status"><span className={`state-dot ${task.lifecycleState}`} />{lifecycleLabels[task.lifecycleState]}</div>
      {task.labels.length > 0 && <div className="label-row">{task.labels.slice(0, 3).map((label) => <span key={label}>{label}</span>)}</div>}
      <div className="task-meta">
        <span title={sessions.title}><Users size={14} />{sessions.text}</span>
        {task.branch && <span title={task.branch}><GitBranch size={14} />{task.branch.replace(/^codex\/task-/, "")}</span>}
        {task.unreadKinds.length > 0 && <span className="unread" title="未读提醒"><Bell size={14} />{task.unreadKinds.length}</span>}
        {task.blockedBy.length > 0 && <span title="存在阻塞"><MessageSquareMore size={14} />阻塞</span>}
        {task.dependencies.length > 0 && <span title={`${task.dependencies.length} 个依赖`}><Link2 size={14} />{task.dependencies.length}</span>}
        {task.dueDate && <span title={`到期 ${task.dueDate}`}><CalendarClock size={14} />{new Date(task.dueDate).toLocaleDateString()}</span>}
      </div>
    </button>
    <button className="icon-button move-button" aria-label="移动任务" title="拖动或打开移动菜单" onClick={onOpenMove} {...drag.listeners} {...drag.attributes}><Move size={16} /></button>
  </article>;
}
