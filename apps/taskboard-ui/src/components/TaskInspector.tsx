import { PanelRightClose } from "lucide-react";
import { useEffect, useState } from "react";
import type { BoardTask, TaskDetailSnapshot } from "../api/types.js";
import { TaskDetail, type TaskDetailProps } from "./TaskDetail.js";
import { normalizedLines, TaskEditor, type TaskEditorValue } from "./TaskEditor.js";

export type InspectorMode = "closed" | "create" | "detail";

function blankValue(executionMode: TaskEditorValue["executionMode"]): TaskEditorValue {
  return { title: "", description: "", priority: "medium", acceptanceCriteriaText: "", labelsText: "", dueDate: "", parentTaskId: "", sourceTaskId: "", executionMode };
}

function taskValue(task: BoardTask): TaskEditorValue {
  return {
    title: task.title, description: task.description, priority: task.priority,
    acceptanceCriteriaText: task.acceptanceCriteria.join("\n"), labelsText: task.labels.join("\n"),
    dueDate: task.dueDate?.slice(0, 10) ?? "", parentTaskId: task.parentTaskId ?? "", sourceTaskId: task.sourceTaskId ?? "", executionMode: task.executionMode,
  };
}

export function TaskInspector({ mode, task, detail, tasks, defaultExecutionMode, detailActions, onClose, onCreate, onUpdate }: {
  mode: InspectorMode;
  task?: BoardTask;
  detail?: TaskDetailSnapshot | null;
  tasks: BoardTask[];
  defaultExecutionMode: TaskEditorValue["executionMode"];
  detailActions?: Omit<TaskDetailProps, "task" | "detail" | "onClose" | "onEdit">;
  onClose(): void;
  onCreate(value: TaskEditorValue): Promise<void>;
  onUpdate(task: BoardTask, value: TaskEditorValue): Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  useEffect(() => setEditing(false), [mode, task?.id]);
  const close = () => { setEditing(false); onClose(); };

  return <aside className={`task-inspector mode-${mode}`} aria-label="Task inspector">
    {mode === "closed" && <div className="inspector-empty"><span>No task selected</span></div>}
    {mode === "create" && <><header className="inspector-header"><div><span>New task</span><h2>Create task</h2></div><button className="icon-button" aria-label="Close inspector" title="Close inspector" onClick={close}><PanelRightClose size={18} /></button></header><div className="inspector-scroll"><TaskEditor initialValue={blankValue(defaultExecutionMode)} tasks={tasks} formLabel="Create task" submitLabel="Create task" onCancel={close} onSubmit={onCreate} /></div></>}
    {mode === "detail" && task && editing && <><header className="inspector-header"><div><span>{task.key}</span><h2>Edit task</h2></div><button className="icon-button" aria-label="Close editor" title="Close editor" onClick={() => setEditing(false)}><PanelRightClose size={18} /></button></header><div className="inspector-scroll"><TaskEditor initialValue={taskValue(task)} tasks={tasks} editedTaskId={task.id} formLabel="Edit task" submitLabel="Save changes" onCancel={() => setEditing(false)} onSubmit={async (value) => { await onUpdate(task, value); setEditing(false); }} /></div></>}
    {mode === "detail" && task && !editing && detail?.taskId === task.id && detailActions && <TaskDetail task={task} detail={detail} onClose={close} onEdit={() => setEditing(true)} {...detailActions} />}
    {mode === "detail" && (!task || detail?.taskId !== task.id) && <div className="inspector-loading"><button className="icon-button" aria-label="关闭详情" onClick={close}><PanelRightClose size={18} /></button><span>加载任务详情…</span></div>}
  </aside>;
}

export function editorLines(value: TaskEditorValue) {
  return { acceptanceCriteria: normalizedLines(value.acceptanceCriteriaText), labels: normalizedLines(value.labelsText) };
}
