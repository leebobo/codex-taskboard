import { useState } from "react";
import type { TaskboardSnapshot } from "../api/types.js";

export function useTaskboardStore(initial: TaskboardSnapshot) {
  const [snapshot, setSnapshot] = useState(initial);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(initial.selectedTask?.taskId ?? null);
  const [error, setError] = useState<string | null>(null);
  return { snapshot, setSnapshot, selectedTaskId, setSelectedTaskId, error, setError };
}
