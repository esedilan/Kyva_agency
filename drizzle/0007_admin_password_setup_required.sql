ALTER TABLE `users` ADD COLUMN `must_change_password` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
UPDATE `users` SET `password_hash` = 'locked$admin-setup-required', `must_change_password` = 1 WHERE `account_type` = 'admin';
