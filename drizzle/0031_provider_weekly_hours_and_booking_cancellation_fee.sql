ALTER TABLE `profiles` ADD COLUMN `weekly_hours` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `bookings` ADD COLUMN `cancelled_by` integer;
--> statement-breakpoint
ALTER TABLE `bookings` ADD COLUMN `cancel_fee_mxn` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `bookings` ADD COLUMN `cancel_fee_other_mxn` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `bookings` ADD COLUMN `cancel_fee_platform_mxn` integer DEFAULT 0 NOT NULL;
