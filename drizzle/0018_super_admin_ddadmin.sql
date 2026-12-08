ALTER TABLE `users` ADD COLUMN `is_super_admin` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE TABLE `admin_account_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`actor_id` integer NOT NULL,
	`actor_name` text DEFAULT '' NOT NULL,
	`target_id` integer NOT NULL,
	`target_name` text DEFAULT '' NOT NULL,
	`target_email` text DEFAULT '' NOT NULL,
	`target_username` text DEFAULT '' NOT NULL,
	`action` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `app_settings` (`key`, `value`, `updated_at`) VALUES ('superadmin_activation_code_hash', '4a3188fdb1c34b56299372bc1ca0ab2cd1e300a7137ab7c3bfdbce6124a5fef1', 0) ON CONFLICT(`key`) DO NOTHING;
