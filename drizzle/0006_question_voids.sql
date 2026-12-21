CREATE TABLE `question_voids` (
	`id` text PRIMARY KEY NOT NULL,
	`attempt_id` text NOT NULL,
	`question_id` text NOT NULL,
	`rule_change_id` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`attempt_id`) REFERENCES `attempts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`question_id`) REFERENCES `questions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`rule_change_id`) REFERENCES `rule_changes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `question_voids_attempt_question` ON `question_voids` (`attempt_id`,`question_id`);--> statement-breakpoint
-- Voids are insert-only, and a submitted attempt is never re-graded.
CREATE TRIGGER question_voids_immutable BEFORE UPDATE ON question_voids
BEGIN SELECT RAISE(ABORT, 'question voids are insert-only'); END;
--> statement-breakpoint
CREATE TRIGGER question_voids_no_delete BEFORE DELETE ON question_voids
BEGIN SELECT RAISE(ABORT, 'question voids are insert-only'); END;
--> statement-breakpoint
CREATE TRIGGER question_voids_not_submitted BEFORE INSERT ON question_voids
WHEN (SELECT status FROM attempts WHERE id = NEW.attempt_id) = 'submitted'
BEGIN SELECT RAISE(ABORT, 'attempt is submitted'); END;
