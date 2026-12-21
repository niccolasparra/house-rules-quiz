CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`attempt_id` text NOT NULL,
	`to_version_id` text NOT NULL,
	`check_id` text,
	`change_ids` text NOT NULL,
	`body` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`attempt_id`) REFERENCES `attempts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_version_id`) REFERENCES `rule_versions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`check_id`) REFERENCES `rule_checks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_attempt_version` ON `notifications` (`attempt_id`,`to_version_id`);--> statement-breakpoint
CREATE TABLE `rule_changes` (
	`id` text PRIMARY KEY NOT NULL,
	`from_version_id` text NOT NULL,
	`to_version_id` text NOT NULL,
	`type` text NOT NULL,
	`old_unit_id` text,
	`new_unit_id` text,
	`tags` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`from_version_id`) REFERENCES `rule_versions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_version_id`) REFERENCES `rule_versions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`old_unit_id`) REFERENCES `rule_units`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`new_unit_id`) REFERENCES `rule_units`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `rule_changes_versions` ON `rule_changes` (`from_version_id`,`to_version_id`);--> statement-breakpoint
CREATE TABLE `rule_checks` (
	`id` text PRIMARY KEY NOT NULL,
	`building_id` text NOT NULL,
	`outcome` text NOT NULL,
	`from_version_id` text,
	`to_version_id` text NOT NULL,
	`change_count` integer NOT NULL,
	`report` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`building_id`) REFERENCES `buildings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`from_version_id`) REFERENCES `rule_versions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_version_id`) REFERENCES `rule_versions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `rule_checks_building_created` ON `rule_checks` (`building_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `rule_units` (
	`id` text PRIMARY KEY NOT NULL,
	`rule_version_id` text NOT NULL,
	`unit_key` text NOT NULL,
	`position` integer NOT NULL,
	`section` text NOT NULL,
	`text` text NOT NULL,
	`normalized_text` text NOT NULL,
	`tags` text NOT NULL,
	`tag_source` text NOT NULL,
	FOREIGN KEY (`rule_version_id`) REFERENCES `rule_versions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rule_units_version_key` ON `rule_units` (`rule_version_id`,`unit_key`);--> statement-breakpoint
ALTER TABLE `attempts` ADD `check_in` text;--> statement-breakpoint
ALTER TABLE `attempts` ADD `check_out` text;--> statement-breakpoint
ALTER TABLE `attempts` ADD `guests_count` integer;--> statement-breakpoint
ALTER TABLE `attempts` ADD `has_car` integer;--> statement-breakpoint
ALTER TABLE `attempts` ADD `has_pet` integer;--> statement-breakpoint
-- Rule units, changes and checks are insert-only: a new rules version adds rows, it never edits old ones.
CREATE TRIGGER rule_units_immutable BEFORE UPDATE ON rule_units
BEGIN SELECT RAISE(ABORT, 'rule units are insert-only'); END;
--> statement-breakpoint
CREATE TRIGGER rule_units_no_delete BEFORE DELETE ON rule_units
BEGIN SELECT RAISE(ABORT, 'rule units are insert-only'); END;
--> statement-breakpoint
CREATE TRIGGER rule_changes_immutable BEFORE UPDATE ON rule_changes
BEGIN SELECT RAISE(ABORT, 'rule changes are insert-only'); END;
--> statement-breakpoint
CREATE TRIGGER rule_changes_no_delete BEFORE DELETE ON rule_changes
BEGIN SELECT RAISE(ABORT, 'rule changes are insert-only'); END;
--> statement-breakpoint
CREATE TRIGGER rule_checks_immutable BEFORE UPDATE ON rule_checks
BEGIN SELECT RAISE(ABORT, 'rule checks are insert-only'); END;
--> statement-breakpoint
-- A queued message keeps its content; only its delivery status may change.
CREATE TRIGGER notifications_content_immutable
BEFORE UPDATE OF attempt_id, to_version_id, change_ids, body, check_id ON notifications
BEGIN SELECT RAISE(ABORT, 'notification content is immutable'); END;
