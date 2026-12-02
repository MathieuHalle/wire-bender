CREATE TABLE `board_tags` (
	`tag` text NOT NULL,
	`board_id` text NOT NULL,
	PRIMARY KEY(`tag`, `board_id`)
);
--> statement-breakpoint
CREATE INDEX `board_tags_board_idx` ON `board_tags` (`board_id`);--> statement-breakpoint
ALTER TABLE `boards` ADD `hidden_at` integer;--> statement-breakpoint
ALTER TABLE `boards` ADD `changed_at` integer;--> statement-breakpoint
ALTER TABLE `boards` ADD `part_count` integer;--> statement-breakpoint
ALTER TABLE `boards` ADD `kind` text;--> statement-breakpoint
ALTER TABLE `boards` ADD `board_line` text;--> statement-breakpoint
CREATE INDEX `boards_listing_idx` ON `boards` (`changed_at`,`id`) WHERE visibility = 'view' and password_hash is null and trashed_at is null and hidden_at is null and part_count > 0;