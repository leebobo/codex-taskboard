CREATE VIRTUAL TABLE IF NOT EXISTS task_search USING fts5(
  task_id UNINDEXED,
  title,
  description,
  acceptance_criteria,
  comments,
  execution_results,
  session_summaries,
  tokenize = 'unicode61 remove_diacritics 2'
);
