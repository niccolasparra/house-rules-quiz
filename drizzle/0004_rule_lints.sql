CREATE TABLE `rule_lints` (
	`id` text PRIMARY KEY NOT NULL,
	`rule_version_id` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`items` text NOT NULL,
	`dropped` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`rule_version_id`) REFERENCES `rule_versions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `rule_lints_rule_version` ON `rule_lints` (`rule_version_id`,`created_at`);