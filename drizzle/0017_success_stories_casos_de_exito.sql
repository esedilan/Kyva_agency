CREATE TABLE `success_stories` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`profile_id` integer,
	`contract_id` integer,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`category` text DEFAULT '' NOT NULL,
	`client_label` text DEFAULT '' NOT NULL,
	`result_text` text DEFAULT '' NOT NULL,
	`media_type` text DEFAULT 'text' NOT NULL,
	`media_blob_key` text DEFAULT '' NOT NULL,
	`media_mime` text DEFAULT '' NOT NULL,
	`thumb_blob_key` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'published' NOT NULL,
	`moderation_status` text DEFAULT 'passed' NOT NULL,
	`moderation_reason` text DEFAULT '' NOT NULL,
	`is_example` integer DEFAULT 0 NOT NULL,
	`views_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `success_story_likes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`story_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`story_id`) REFERENCES `success_stories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `success_story_likes_pair_unique` ON `success_story_likes` (`story_id`, `user_id`);
