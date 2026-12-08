CREATE TABLE `identity_verifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL REFERENCES `users`(`id`),
	`doc_type` text DEFAULT 'ine' NOT NULL,
	`legal_name` text DEFAULT '' NOT NULL,
	`doc_number` text DEFAULT '' NOT NULL,
	`curp` text DEFAULT '' NOT NULL,
	`address` text DEFAULT '' NOT NULL,
	`front_blob_key` text DEFAULT '' NOT NULL,
	`back_blob_key` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pendiente' NOT NULL,
	`review_note` text DEFAULT '' NOT NULL,
	`reviewed_by` integer,
	`reviewed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `identity_verifications_user_unique` ON `identity_verifications` (`user_id`);
--> statement-breakpoint
CREATE TABLE `payment_verifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL REFERENCES `users`(`id`),
	`channel` text NOT NULL,
	`kind` text NOT NULL,
	`contract_id` integer REFERENCES `contracts`(`id`),
	`weekly_log_id` integer REFERENCES `weekly_logs`(`id`),
	`mp_payment_id` integer REFERENCES `mp_payments`(`id`),
	`plan` text DEFAULT '' NOT NULL,
	`amount_mxn` integer NOT NULL,
	`reference` text NOT NULL,
	`payer_name` text DEFAULT '' NOT NULL,
	`transfer_key` text DEFAULT '' NOT NULL,
	`proof_blob_key` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pendiente' NOT NULL,
	`review_note` text DEFAULT '' NOT NULL,
	`reviewed_by` integer,
	`reviewed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
