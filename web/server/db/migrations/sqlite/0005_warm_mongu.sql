DROP INDEX `videos_source_item_idx`;--> statement-breakpoint
-- Earlier imports could store the same provider item twice. Keep every video, but only the first ready
-- copy keeps its provider link (the others become plain videos) so the unique index can be built.
UPDATE `videos` SET `source_item_id` = NULL WHERE `id` IN (
	SELECT `id` FROM (
		SELECT `id`, row_number() OVER (
			PARTITION BY `family_id`, `source`, `source_item_id`
			ORDER BY (`status` = 'ready') DESC, `created_at`, `id`
		) AS `n`
		FROM `videos`
		WHERE `source_item_id` IS NOT NULL
	) WHERE `n` > 1
);--> statement-breakpoint
CREATE UNIQUE INDEX `videos_source_item_uidx` ON `videos` (`family_id`,`source`,`source_item_id`);
