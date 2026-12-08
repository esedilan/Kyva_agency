ALTER TABLE `reviews` ADD COLUMN `image_keys` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `contracts` ADD COLUMN `service_id` integer REFERENCES `services`(`id`);
