-- Questions are never edited: a rules change creates a new rule version and new questions.
CREATE TRIGGER questions_immutable
BEFORE UPDATE ON questions
BEGIN
  SELECT RAISE(ABORT, 'questions are immutable');
END;
--> statement-breakpoint
-- The question order and weights of an attempt are frozen at creation.
CREATE TRIGGER attempts_snapshot_immutable
BEFORE UPDATE OF question_ids, weights, rule_version_id, building_id, token ON attempts
BEGIN
  SELECT RAISE(ABORT, 'attempt snapshot is immutable');
END;
--> statement-breakpoint
-- A submitted attempt is read-only.
CREATE TRIGGER attempts_submitted_readonly
BEFORE UPDATE ON attempts
WHEN OLD.status = 'submitted'
BEGIN
  SELECT RAISE(ABORT, 'attempt is submitted');
END;
--> statement-breakpoint
CREATE TRIGGER answers_submitted_readonly_update
BEFORE UPDATE ON answers
WHEN (SELECT status FROM attempts WHERE id = OLD.attempt_id) = 'submitted'
BEGIN
  SELECT RAISE(ABORT, 'attempt is submitted');
END;
--> statement-breakpoint
CREATE TRIGGER answers_submitted_readonly_insert
BEFORE INSERT ON answers
WHEN (SELECT status FROM attempts WHERE id = NEW.attempt_id) = 'submitted'
BEGIN
  SELECT RAISE(ABORT, 'attempt is submitted');
END;
