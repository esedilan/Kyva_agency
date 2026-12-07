ALTER TABLE `payments` ADD COLUMN `commission_mxn` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `payments` ADD COLUMN `pro_net_mxn` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `profiles` ADD COLUMN `stripe_account_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `profiles` ADD COLUMN `payouts_enabled` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `profiles` ADD COLUMN `payout_requested_at` integer;
--> statement-breakpoint
CREATE TABLE `security_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`email` text NOT NULL,
	`kind` text NOT NULL,
	`created_at` integer NOT NULL
);
