-- A date-only deadline is distinct from an explicitly timed task.
-- Existing timestamps are deliberately not inferred or rewritten.
ALTER TABLE crm_tasks ADD COLUMN due_on DATE;
ALTER TABLE crm_tasks ADD COLUMN result TEXT;
