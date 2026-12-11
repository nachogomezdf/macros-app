CREATE TABLE `plan_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`drive_file_id` text,
	`sheet_name` text NOT NULL,
	`sheet_names` text DEFAULT '[]' NOT NULL,
	`phase` text,
	`title` text,
	`notes` text,
	`source` text NOT NULL,
	`drive_modified_time` text,
	`content_hash` text NOT NULL,
	`raw_json` text NOT NULL,
	`imported_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `plan_versions_user_idx` ON `plan_versions` (`user_id`,`imported_at`);--> statement-breakpoint
CREATE TABLE `set_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`session_id` text NOT NULL,
	`plan_exercise_key` text,
	`exercise_id` text NOT NULL,
	`set_index` integer NOT NULL,
	`role` text NOT NULL,
	`weight_kg` real NOT NULL,
	`reps` integer NOT NULL,
	`rir` integer,
	`completed_at` integer NOT NULL,
	`note` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`) REFERENCES `training_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`exercise_id`) REFERENCES `exercises`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `set_logs_session_idx` ON `set_logs` (`session_id`);--> statement-breakpoint
CREATE INDEX `set_logs_user_exercise_idx` ON `set_logs` (`user_id`,`exercise_id`);--> statement-breakpoint
CREATE TABLE `training_blocks` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`plan_version_id` text NOT NULL,
	`start_date` text NOT NULL,
	`planned_end_date` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`cycle_order` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`plan_version_id`) REFERENCES `plan_versions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `training_blocks_user_idx` ON `training_blocks` (`user_id`,`status`);--> statement-breakpoint
CREATE TABLE `training_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`block_id` text,
	`plan_version_id` text,
	`kind` text NOT NULL,
	`day_number` integer,
	`week` integer,
	`seq` integer,
	`planned_date` text,
	`date` text,
	`status` text DEFAULT 'planned' NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	`note` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`block_id`) REFERENCES `training_blocks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`plan_version_id`) REFERENCES `plan_versions`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `training_sessions_user_idx` ON `training_sessions` (`user_id`,`date`);--> statement-breakpoint
CREATE INDEX `training_sessions_block_idx` ON `training_sessions` (`block_id`);--> statement-breakpoint
CREATE TABLE `training_settings` (
	`user_id` text PRIMARY KEY NOT NULL,
	`drive_file_id` text,
	`sheet_name` text,
	`cycle_order` text DEFAULT '[]' NOT NULL,
	`dumbbell_increment_kg` real DEFAULT 2 NOT NULL,
	`bar_max_kg` real DEFAULT 200 NOT NULL,
	`last_checked_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `weight_overrides` (
	`user_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`weights_kg` text NOT NULL,
	`reason` text NOT NULL,
	`source_session_id` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `exercise_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`exercise_id`) REFERENCES `exercises`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `exercises` ADD `muscle_group` text;