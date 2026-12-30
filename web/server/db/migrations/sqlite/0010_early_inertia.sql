CREATE TABLE `highlight_consents` (
	`user_id` text PRIMARY KEY NOT NULL,
	`version` text NOT NULL,
	`ai` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `highlight_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`album_id` text,
	`requested_by_id` text,
	`request_key` text NOT NULL,
	`state` text DEFAULT 'queued' NOT NULL,
	`progress` real DEFAULT 0 NOT NULL,
	`mood` text NOT NULL,
	`seconds` integer NOT NULL,
	`portrait` integer DEFAULT false NOT NULL,
	`title` text,
	`locale` text,
	`music` text,
	`ai` integer DEFAULT false NOT NULL,
	`cut` text,
	`next_cut` text,
	`film_key` text,
	`poster_key` text,
	`film_bytes` integer,
	`film_seconds` real,
	`skipped` integer DEFAULT 0 NOT NULL,
	`saved_video_id` text,
	`error` text,
	`run` integer DEFAULT 1 NOT NULL,
	`tick` integer DEFAULT 0 NOT NULL,
	`step` text,
	`work` text,
	`attempt` integer DEFAULT 0 NOT NULL,
	`cleanup_pending` integer DEFAULT false NOT NULL,
	`metered_at` integer,
	`step_started_at` integer,
	`expires_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`album_id`) REFERENCES `albums`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`requested_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`saved_video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `highlight_jobs_request_uidx` ON `highlight_jobs` (`requested_by_id`,`album_id`,`request_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `highlight_jobs_active_uidx` ON `highlight_jobs` (`album_id`,`requested_by_id`) WHERE state in ('queued', 'looking', 'choosing', 'rendering');--> statement-breakpoint
CREATE INDEX `highlight_jobs_family_idx` ON `highlight_jobs` (`family_id`);--> statement-breakpoint
CREATE INDEX `highlight_jobs_state_idx` ON `highlight_jobs` (`state`,`updated_at`);--> statement-breakpoint
CREATE TABLE `highlight_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`kind` text NOT NULL,
	`month` text NOT NULL,
	`family_id` text NOT NULL,
	`album_id` text NOT NULL,
	`user_id` text NOT NULL,
	`counted` integer DEFAULT true NOT NULL,
	`cost` integer DEFAULT 0 NOT NULL,
	`reserved` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `highlight_usage_month_idx` ON `highlight_usage` (`month`,`family_id`);--> statement-breakpoint
CREATE INDEX `highlight_usage_job_idx` ON `highlight_usage` (`job_id`);--> statement-breakpoint
CREATE TABLE `media_analysis` (
	`video_id` text PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`moments` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE cascade
);
