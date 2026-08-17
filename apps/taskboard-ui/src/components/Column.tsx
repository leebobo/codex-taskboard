import { useState } from "react";
import { useDroppable } from "@dnd-kit/core";
import type { BoardColumn, BoardTask } from "../api/types.js";
import { TaskCard } from "./TaskCard.js";

const PAGE_SIZE = 100;

export function Column({ column, tasks, selectedTaskId, checkedTaskIds, onCheck, onSelect, onOpenMove }: { column: BoardColumn; tasks: BoardTask[]; selectedTaskId: string | null; checkedTaskIds: Set<string>; onCheck(id: string, checked: boolean): void; onSelect(id: string): void; onOpenMove(task: BoardTask): void }) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const overLimit = column.wipLimit !== null && tasks.length > column.wipLimit;
  const drop = useDroppable({ id: column.id, data: { column } });
  const visible = tasks.slice(0, limit);
  return <section ref={drop.setNodeRef} className={`board-column ${drop.isOver ? "drop-target" : ""}`} aria-labelledby={`column-${column.id}`} data-column={column.semanticType}>
    <header><div><span className={`column-mark ${column.semanticType}`} /><h2 id={`column-${column.id}`}>{column.name}</h2><b>{tasks.length}</b></div>{column.wipLimit !== null && <span className={overLimit ? "wip exceeded" : "wip"}>WIP {tasks.length}/{column.wipLimit}</span>}</header>
    <div className="column-tasks">{visible.map((task) => <TaskCard key={task.id} task={task} selected={selectedTaskId === task.id} checked={checkedTaskIds.has(task.id)} onCheck={(checked) => onCheck(task.id, checked)} onSelect={() => onSelect(task.id)} onOpenMove={() => onOpenMove(task)} />)}
      {tasks.length === 0 && <div className="empty-column">暂无任务</div>}
      {limit < tasks.length && <button className="load-more" onClick={() => setLimit((value) => value + PAGE_SIZE)}>显示更多 ({tasks.length - limit})</button>}
    </div>
  </section>;
}
