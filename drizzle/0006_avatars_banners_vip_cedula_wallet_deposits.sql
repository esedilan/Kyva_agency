ALTER TABLE `users` ADD COLUMN `avatar_blob_key` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `users` ADD COLUMN `wallet_balance_mxn` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `profiles` ADD COLUMN `banner_blob_key` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `profiles` ADD COLUMN `is_vip` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `verifications` ADD COLUMN `cedula_blob_key` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `verifications` ADD COLUMN `cedula_number` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `verifications` ADD COLUMN `review_note` text DEFAULT '' NOT NULL;
--> statement-breakpoint
CREATE TABLE `wallet_deposits` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `user_id` integer NOT NULL REFERENCES `users`(`id`),
  `gross_mxn` integer NOT NULL,
  `fee_mxn` integer NOT NULL DEFAULT 0,
  `net_mxn` integer NOT NULL DEFAULT 0,
  `method` text DEFAULT 'card' NOT NULL,
  `status` text DEFAULT 'confirmed_test' NOT NULL,
  `reference` text NOT NULL,
  `created_at` integer NOT NULL
);
