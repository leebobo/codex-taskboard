import type { DatabaseHandle } from "./database.js";

export function refreshTaskSearch(database: DatabaseHandle, taskId: string): void {
  const task = database.db.prepare(
    "SELECT title, description, acceptance_criteria_json FROM tasks WHERE id = ?"
  ).get(taskId) as {
    title: string;
    description: string;
    acceptance_criteria_json: string;
  } | undefined;
  database.db.prepare("DELETE FROM task_search WHERE task_id = ?").run(taskId);
  if (!task) return;
  const comments = database.db.prepare(
    "SELECT COALESCE(group_concat(body, ' '), '') AS text FROM comments WHERE task_id = ?"
  ).get(taskId) as { text: string };
  const results = database.db.prepare(
    "SELECT COALESCE(group_concat(evidence_json, ' '), '') AS text FROM execution_results WHERE task_id = ?"
  ).get(taskId) as { text: string };
  const sessions = database.db.prepare(
    "SELECT COALESCE(group_concat(summary, ' '), '') AS text FROM session_associations WHERE task_id = ?"
  ).get(taskId) as { text: string };
  const criteria = (JSON.parse(task.acceptance_criteria_json) as string[]).join(" ");
  database.db.prepare(`
    INSERT INTO task_search(
      task_id, title, description, acceptance_criteria, comments, execution_results, session_summaries
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(taskId, task.title, task.description, criteria, comments.text, results.text, sessions.text);
}
