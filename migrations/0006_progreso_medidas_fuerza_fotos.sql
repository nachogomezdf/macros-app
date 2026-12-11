CREATE TABLE `exercises` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`is_key` integer DEFAULT false NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `exercises_user_name_uq` ON `exercises` (`user_id`,`name`);--> statement-breakpoint
CREATE TABLE `lifts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`exercise_id` text NOT NULL,
	`weight_kg` real NOT NULL,
	`reps` integer NOT NULL,
	`rir` integer,
	`note` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`exercise_id`) REFERENCES `exercises`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `lifts_user_date_exercise_uq` ON `lifts` (`user_id`,`date`,`exercise_id`);--> statement-breakpoint
CREATE TABLE `measurements` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`type` text NOT NULL,
	`value_cm` real NOT NULL,
	`note` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `measurements_user_date_type_uq` ON `measurements` (`user_id`,`date`,`type`);--> statement-breakpoint
CREATE TABLE `progress_photos` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`pose` text NOT NULL,
	`storage_path` text NOT NULL,
	`weight_kg` real,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `progress_photos_user_date_pose_uq` ON `progress_photos` (`user_id`,`date`,`pose`);--> statement-breakpoint
ALTER TABLE `user_settings` ADD `measure_reminder` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `user_settings` ADD `measure_reminder_day` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `user_settings` ADD `measure_last_reminder` text;--> statement-breakpoint
ALTER TABLE `weight_entries` ADD `fasted` integer DEFAULT true NOT NULL;
--> statement-breakpoint
-- Pesajes que ya tienen en la nota "post entreno" o "después de comer" dejan de ser en ayunas.
UPDATE `weight_entries` SET `fasted` = 0 WHERE lower(`note`) LIKE '%post entreno%' OR lower(`note`) LIKE '%post-entreno%' OR lower(`note`) LIKE '%post workout%' OR lower(`note`) LIKE '%despues de comer%' OR lower(`note`) LIKE '%después de comer%' OR lower(`note`) LIKE '%after eating%';
