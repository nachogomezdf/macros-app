ALTER TABLE `meal_templates` ADD `servings` real DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `user_settings` ADD `creatine_reminder` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `user_settings` ADD `creatine_last_reminder` text;--> statement-breakpoint
ALTER TABLE `user_settings` ADD `last_push_kind` text;