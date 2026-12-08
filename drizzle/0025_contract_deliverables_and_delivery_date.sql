ALTER TABLE `contracts` ADD COLUMN `deliverables` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `contracts` ADD COLUMN `delivery_date` text DEFAULT '' NOT NULL;
