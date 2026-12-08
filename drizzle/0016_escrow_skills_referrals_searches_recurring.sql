ALTER TABLE `users` ADD COLUMN `referral_code` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `users` ADD COLUMN `referred_by_id` integer;
--> statement-breakpoint
ALTER TABLE `profiles` ADD COLUMN `is_pro` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `services` ADD COLUMN `tiers` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `services` ADD COLUMN `extras` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `contracts` ADD COLUMN `payment_mode` text DEFAULT 'immediate' NOT NULL;
--> statement-breakpoint
ALTER TABLE `contracts` ADD COLUMN `escrow_status` text DEFAULT 'none' NOT NULL;
--> statement-breakpoint
ALTER TABLE `contracts` ADD COLUMN `delivered_at` integer;
--> statement-breakpoint
ALTER TABLE `contracts` ADD COLUMN `include_nda` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `contracts` ADD COLUMN `ip_transfer` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `contracts` ADD COLUMN `recurring_plan_id` integer;
--> statement-breakpoint
ALTER TABLE `payments` ADD COLUMN `referral_discount_mxn` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE TABLE `skill_tests` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`category` text NOT NULL,
	`score` integer DEFAULT 0 NOT NULL,
	`passed` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `referrals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`referrer_id` integer NOT NULL,
	`referred_id` integer NOT NULL,
	`status` text DEFAULT 'invited' NOT NULL,
	`discount_used` integer DEFAULT 0 NOT NULL,
	`reward_mxn` integer DEFAULT 0 NOT NULL,
	`rewarded_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`referrer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`referred_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `referrals_referred_id_unique` ON `referrals` (`referred_id`);
--> statement-breakpoint
CREATE TABLE `saved_searches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`query` text DEFAULT '' NOT NULL,
	`category` text DEFAULT '' NOT NULL,
	`location` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `recurring_plans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`client_id` integer NOT NULL,
	`professional_id` integer NOT NULL,
	`title` text NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`amount_mxn` integer NOT NULL,
	`method` text DEFAULT 'card' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`next_charge_at` integer NOT NULL,
	`last_charge_at` integer,
	`charges_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`professional_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
