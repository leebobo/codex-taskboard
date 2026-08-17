import { DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { useState } from "react";
import type { BoardColumn, BoardTask } from "../api/types.js";
import { boardKeyboardSensorOptions } from "./board-keyboard-coordinates.js";
import { Column } from "./Column.js";

export function Board({ columns, tasks, selectedTaskId, checkedTaskIds = new Set(), onCheck = () => undefined, onSelect, onMove }: { columns: BoardColumn[]; tasks: BoardTask[]; selectedTaskId: string | null; checkedTaskIds?: Set<string>; onCheck?(id: string, checked: boolean): void; onSelect(id: string): void; onMove(task: BoardTask, target: BoardColumn, targetPosition?: number): void }) {
  const [moving, setMoving] = useState<BoardTask | null>(null);
  const [gate, setGate] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, boardKeyboardSensorOptions),
  );
  function choose(target: BoardColumn) { if (moving) chooseFor(moving, target); }
  function dragEnd(event: DragEndEvent) {
    const task = event.active.data.current?.task as BoardTask | undefined;
    const targetColumn = event.over?.data.current?.column as BoardColumn | undefined;
    const overTask = event.over?.data.current?.task as BoardTask | undefined;
    const resolved = targetColumn ?? (overTask ? columns.find((column) => column.id === overTask.visualColumnId) : undefined);
    if (!task || !resolved) return;
    const targetPosition = overTask ? tasks.filter((item) => item.visualColumnId === resolved.id).findIndex((item) => item.id === overTask.id) : undefined;
    chooseFor(task, resolved, targetPosition);
  }
  function chooseFor(task: BoardTask, target: BoardColumn, targetPosition?: number) {
    if (target.semanticType === "in_review" && task.lifecycleState !== "in_review") setGate("需要完整的验收证据");
    else if (target.semanticType === "done" && task.lifecycleState !== "done") setGate("仅用户验收可以完成任务");
    else { onMove(task, target, targetPosition); setGate(null); }
    setMoving(null);
  }
  return <div className="board-wrap">
    {gate && <div className="inline-alert" role="alert">{gate}</div>}
    <DndContext sensors={sensors} onDragEnd={dragEnd}><div className="board" role="region" aria-label="Task board">
      {columns.map((column) => <Column key={column.id} column={column} tasks={tasks.filter((task) => task.visualColumnId === column.id && !task.deletedAt)} selectedTaskId={selectedTaskId} checkedTaskIds={checkedTaskIds} onCheck={onCheck} onSelect={onSelect} onOpenMove={setMoving} />)}
    </div></DndContext>
    {moving && <div className="move-menu" role="menu" aria-label="选择目标列"><div className="move-title">移动 {moving.key}</div>{columns.map((column) => <button role="menuitem" key={column.id} onClick={() => choose(column)}>{column.name}</button>)}<button onClick={() => setMoving(null)}>取消</button></div>}
  </div>;
}
