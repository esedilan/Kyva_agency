ALTER TABLE `services` ADD COLUMN `billing_type` text DEFAULT 'fixed' NOT NULL;
--> statement-breakpoint
ALTER TABLE `contracts` ADD COLUMN `billing_type` text DEFAULT 'fixed' NOT NULL;
--> statement-breakpoint
ALTER TABLE `contracts` ADD COLUMN `hourly_rate_mxn` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE TABLE `weekly_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`contract_id` integer NOT NULL,
	`professional_id` integer NOT NULL,
	`client_id` integer NOT NULL,
	`week_start` text NOT NULL,
	`week_end` text NOT NULL,
	`total_seconds` integer DEFAULT 0 NOT NULL,
	`total_amount_mxn` integer DEFAULT 0 NOT NULL,
	`hourly_rate_mxn` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'submitted' NOT NULL,
	`client_note` text DEFAULT '' NOT NULL,
	`payment_id` integer,
	`submitted_at` integer NOT NULL,
	`reviewed_at` integer,
	`paid_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`contract_id`) REFERENCES `contracts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`professional_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payment_id`) REFERENCES `payments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `time_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`contract_id` integer NOT NULL,
	`professional_id` integer NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`duration_sec` integer DEFAULT 0 NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`source` text DEFAULT 'timer' NOT NULL,
	`weekly_log_id` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`contract_id`) REFERENCES `contracts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`professional_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`weekly_log_id`) REFERENCES `weekly_logs`(`id`) ON UPDATE no action ON DELETE no action
);
