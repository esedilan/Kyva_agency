CREATE TABLE `site_content` (
	`key` text PRIMARY KEY NOT NULL,
	`kind` text DEFAULT 'text' NOT NULL,
	`value` text DEFAULT '' NOT NULL,
	`value_en` text DEFAULT '' NOT NULL,
	`updated_by_id` integer DEFAULT 0 NOT NULL,
	`updated_by_name` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT 0 NOT NULL,
	`updated_at` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `site_content_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`actor_id` integer NOT NULL,
	`actor_name` text DEFAULT '' NOT NULL,
	`slot_key` text NOT NULL,
	`slot_label` text DEFAULT '' NOT NULL,
	`action` text NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT 0 NOT NULL
);
