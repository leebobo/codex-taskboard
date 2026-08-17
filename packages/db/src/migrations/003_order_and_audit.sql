ALTER TABLE tasks ADD COLUMN task_position INTEGER NOT NULL DEFAULT 0;

UPDATE tasks
SET task_position = (
  SELECT COUNT(*) - 1
  FROM tasks AS preceding
  WHERE preceding.visual_column_id = tasks.visual_column_id
    AND (preceding.created_at < tasks.created_at OR (preceding.created_at = tasks.created_at AND preceding.id <= tasks.id))
);

CREATE INDEX IF NOT EXISTS tasks_column_position
  ON tasks(project_id, visual_column_id, task_position, id);

CREATE UNIQUE INDEX IF NOT EXISTS audit_idempotent_operation
  ON audit_events(idempotency_key, operation)
  WHERE idempotency_key IS NOT NULL;
