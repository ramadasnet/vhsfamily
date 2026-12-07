CREATE TABLE `geocoding_state` (
	`key` text PRIMARY KEY NOT NULL,
	`name` text,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `geocoding_state_expires_idx` ON `geocoding_state` (`expires_at`);--> statement-breakpoint
ALTER TABLE `import_jobs` ADD `fallback_city` text;--> statement-breakpoint
ALTER TABLE `videos` ADD `location_name` text;--> statement-breakpoint
ALTER TABLE `videos` ADD `location_provider` text;--> statement-breakpoint
ALTER TABLE `videos` ADD `location_checked_at` integer;