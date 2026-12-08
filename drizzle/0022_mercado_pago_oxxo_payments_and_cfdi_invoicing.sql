CREATE TABLE `mp_payments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`purpose` text NOT NULL,
	`contract_id` integer,
	`plan` text DEFAULT '' NOT NULL,
	`amount_mxn` integer NOT NULL,
	`mp_method` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`reference` text NOT NULL,
	`oxxo_ticket` text DEFAULT '' NOT NULL,
	`expires_at` integer,
	`confirmed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`contract_id`) REFERENCES `contracts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `fiscal_profiles` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`rfc` text DEFAULT '' NOT NULL,
	`razon_social` text DEFAULT '' NOT NULL,
	`regimen_fiscal` text DEFAULT '' NOT NULL,
	`codigo_postal` text DEFAULT '' NOT NULL,
	`uso_cfdi_default` text DEFAULT '' NOT NULL,
	`csd_cer_blob_key` text DEFAULT '' NOT NULL,
	`csd_cer_name` text DEFAULT '' NOT NULL,
	`csd_key_blob_key` text DEFAULT '' NOT NULL,
	`csd_key_name` text DEFAULT '' NOT NULL,
	`csd_key_password` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fiscal_profiles_user_id_unique` ON `fiscal_profiles` (`user_id`);
--> statement-breakpoint
CREATE TABLE `invoices` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`contract_id` integer NOT NULL,
	`payment_id` integer,
	`client_id` integer NOT NULL,
	`professional_id` integer NOT NULL,
	`status` text DEFAULT 'requested' NOT NULL,
	`receptor_rfc` text DEFAULT '' NOT NULL,
	`receptor_razon_social` text DEFAULT '' NOT NULL,
	`receptor_regimen` text DEFAULT '' NOT NULL,
	`receptor_cp` text DEFAULT '' NOT NULL,
	`uso_cfdi` text DEFAULT '' NOT NULL,
	`emisor_rfc` text DEFAULT '' NOT NULL,
	`emisor_razon_social` text DEFAULT '' NOT NULL,
	`emisor_regimen` text DEFAULT '' NOT NULL,
	`total_mxn` integer DEFAULT 0 NOT NULL,
	`commission_mxn` integer DEFAULT 0 NOT NULL,
	`pro_net_mxn` integer DEFAULT 0 NOT NULL,
	`folio` text DEFAULT '' NOT NULL,
	`cancel_reason` text DEFAULT '' NOT NULL,
	`requested_at` integer NOT NULL,
	`issued_at` integer,
	`cancelled_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`contract_id`) REFERENCES `contracts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payment_id`) REFERENCES `payments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`professional_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invoices_contract_id_unique` ON `invoices` (`contract_id`);
