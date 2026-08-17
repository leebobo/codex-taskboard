import { useState, type FormEvent } from "react";
import type { BoardTask, Priority } from "../api/types.js";

export interface TaskEditorValue {
  title: string;
  description: string;
  priority: Priority;
  acceptanceCriteriaText: string;
  labelsText: string;
  dueDate: string;
  parentTaskId: string;
  sourceTaskId: string;
  executionMode: "worktree" | "existing_branch" | "current_directory";
}

export function normalizedLines(value: string): string[] {
  return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

export function TaskEditor({ initialValue, tasks, editedTaskId, formLabel, submitLabel, onCancel, onSubmit }: {
  initialValue: TaskEditorValue;
  tasks: BoardTask[];
  editedTaskId?: string;
  formLabel: string;
  submitLabel: string;
  onCancel(): void;
  onSubmit(value: TaskEditorValue): Promise<void>;
}) {
  const [value, setValue] = useState(initialValue);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const relationshipTasks = tasks.filter((task) => task.id !== editedTaskId);
  const change = <K extends keyof TaskEditorValue>(key: K, next: TaskEditorValue[K]) => setValue((current) => ({ ...current, [key]: next }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!value.title.trim() || pending) return;
    setPending(true);
    setError(null);
    try {
      await onSubmit(value);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPending(false);
    }
  }

  return <form className="task-editor" aria-label={formLabel} onSubmit={(event) => void submit(event)}>
    {error && <div className="editor-error" role="alert">{error}</div>}
    <label>Title<input value={value.title} onChange={(event) => change("title", event.target.value)} autoFocus /></label>
    <label>Description<textarea value={value.description} onChange={(event) => change("description", event.target.value)} /></label>
    <div className="editor-row">
      <label>Priority<select value={value.priority} onChange={(event) => change("priority", event.target.value as Priority)}>
        <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option>
      </select></label>
      <label>Due date<input type="date" value={value.dueDate} onChange={(event) => change("dueDate", event.target.value)} /></label>
    </div>
    <label>Acceptance criteria<textarea value={value.acceptanceCriteriaText} onChange={(event) => change("acceptanceCriteriaText", event.target.value)} /></label>
    <label>Labels<textarea value={value.labelsText} onChange={(event) => change("labelsText", event.target.value)} /></label>
    <label>Execution mode<select value={value.executionMode} disabled={Boolean(editedTaskId)} onChange={(event) => change("executionMode", event.target.value as TaskEditorValue["executionMode"])}>
      <option value="worktree">Worktree</option><option value="existing_branch">Existing branch</option><option value="current_directory">Current directory</option>
    </select></label>
    <div className="editor-row">
      <label>Parent task<select value={value.parentTaskId} disabled={Boolean(editedTaskId)} onChange={(event) => change("parentTaskId", event.target.value)}>
        <option value="">None</option>{relationshipTasks.map((task) => <option key={task.id} value={task.id}>{task.key} - {task.title}</option>)}
      </select></label>
      <label>Source task<select value={value.sourceTaskId} disabled={Boolean(editedTaskId)} onChange={(event) => change("sourceTaskId", event.target.value)}>
        <option value="">None</option>{relationshipTasks.map((task) => <option key={task.id} value={task.id}>{task.key} - {task.title}</option>)}
      </select></label>
    </div>
    <footer><button type="button" className="secondary-button" disabled={pending} onClick={onCancel}>Cancel</button><button type="submit" className="primary-button" disabled={!value.title.trim() || pending}>{submitLabel}</button></footer>
  </form>;
}
