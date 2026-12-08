ALTER TABLE `profiles` ADD COLUMN `country` text DEFAULT 'México' NOT NULL;
--> statement-breakpoint
ALTER TABLE `profiles` ADD COLUMN `office_address` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `profiles` ADD COLUMN `maps_url` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `requests` ADD COLUMN `country` text DEFAULT 'México' NOT NULL;
--> statement-breakpoint
ALTER TABLE `categories` ADD COLUMN `subcategories` text DEFAULT '' NOT NULL;
