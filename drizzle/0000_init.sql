CREATE TABLE `answers` (
	`attempt_id` text NOT NULL,
	`question_id` text NOT NULL,
	`selected_indices` text NOT NULL,
	`score` real,
	`answered_at` text NOT NULL,
	PRIMARY KEY(`attempt_id`, `question_id`),
	FOREIGN KEY (`attempt_id`) REFERENCES `attempts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`question_id`) REFERENCES `questions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `answers_question` ON `answers` (`question_id`);--> statement-breakpoint
CREATE TABLE `attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`building_id` text NOT NULL,
	`rule_version_id` text NOT NULL,
	`guest_name` text NOT NULL,
	`reservation_ref` text NOT NULL,
	`question_ids` text NOT NULL,
	`weights` text NOT NULL,
	`status` text DEFAULT 'in_progress' NOT NULL,
	`final_score` real,
	`percent` real,
	`passed` integer,
	`served_from_fallback` integer NOT NULL,
	`previous_attempt_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`submitted_at` text,
	FOREIGN KEY (`building_id`) REFERENCES `buildings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`rule_version_id`) REFERENCES `rule_versions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attempts_token_unique` ON `attempts` (`token`);--> statement-breakpoint
CREATE INDEX `attempts_building_guest` ON `attempts` (`building_id`,`reservation_ref`,`guest_name`,`created_at`);--> statement-breakpoint
CREATE TABLE `buildings` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`rules_url` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `buildings_slug_unique` ON `buildings` (`slug`);--> statement-breakpoint
CREATE TABLE `generation_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`building_id` text NOT NULL,
	`rule_version_id` text,
	`outcome` text NOT NULL,
	`provider` text,
	`model` text,
	`latency_ms` integer NOT NULL,
	`attempt_count` integer NOT NULL,
	`candidates` integer NOT NULL,
	`approved` integer NOT NULL,
	`review` integer NOT NULL,
	`rejected` integer NOT NULL,
	`rejected_by_reason` text NOT NULL,
	`provider_calls` text NOT NULL,
	`verifier` text NOT NULL,
	`verifier_model` text,
	`generation_tokens` text NOT NULL,
	`verifier_tokens` text NOT NULL,
	`warning` text,
	`error` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`building_id`) REFERENCES `buildings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`rule_version_id`) REFERENCES `rule_versions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `generation_runs_building_created` ON `generation_runs` (`building_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `questions` (
	`id` text PRIMARY KEY NOT NULL,
	`rule_version_id` text NOT NULL,
	`generation_run_id` text,
	`section` text NOT NULL,
	`stem` text NOT NULL,
	`options` text NOT NULL,
	`correct_indices` text NOT NULL,
	`multi` integer NOT NULL,
	`source_quote` text NOT NULL,
	`risk_score` integer NOT NULL,
	`explanation` text NOT NULL,
	`status` text NOT NULL,
	`rejection_reason` text,
	`rejection_detail` text,
	`verifier_verdict` text,
	`verifier_confidence` real,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`rule_version_id`) REFERENCES `rule_versions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`generation_run_id`) REFERENCES `generation_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `questions_rule_version_status` ON `questions` (`rule_version_id`,`status`);--> statement-breakpoint
CREATE TABLE `rule_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`building_id` text NOT NULL,
	`content_hash` text NOT NULL,
	`markdown` text NOT NULL,
	`fetched_at` text NOT NULL,
	FOREIGN KEY (`building_id`) REFERENCES `buildings`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rule_versions_building_hash` ON `rule_versions` (`building_id`,`content_hash`);