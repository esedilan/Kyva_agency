ALTER TABLE `bookings` ADD COLUMN `contract_id` integer REFERENCES `contracts`(`id`);
--> statement-breakpoint
ALTER TABLE `bookings` ADD COLUMN `reminder_sent_at` integer;
