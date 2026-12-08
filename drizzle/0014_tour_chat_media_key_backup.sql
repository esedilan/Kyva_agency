ALTER TABLE `users` ADD COLUMN `chat_key_backup` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `users` ADD COLUMN `tour_completed_at` integer;
--> statement-breakpoint
UPDATE `users` SET `tour_completed_at` = `created_at`;
--> statement-breakpoint
ALTER TABLE `messages` ADD COLUMN `kind` text DEFAULT 'text' NOT NULL;
--> statement-breakpoint
ALTER TABLE `messages` ADD COLUMN `image_blob_key` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `messages` ADD COLUMN `payload` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `messages` ADD COLUMN `edited_at` integer;
