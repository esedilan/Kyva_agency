CREATE TABLE `payouts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`payment_id` integer NOT NULL,
	`professional_id` integer NOT NULL,
	`contract_id` integer NOT NULL,
	`gross_mxn` integer NOT NULL,
	`commission_mxn` integer DEFAULT 0 NOT NULL,
	`net_mxn` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'guaranteed' NOT NULL,
	`reference` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`payment_id`) REFERENCES `payments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`professional_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`contract_id`) REFERENCES `contracts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payouts_payment_id_unique` ON `payouts` (`payment_id`);
--> statement-breakpoint
INSERT INTO `payouts` (`payment_id`, `professional_id`, `contract_id`, `gross_mxn`, `commission_mxn`, `net_mxn`, `status`, `reference`, `created_at`, `updated_at`)
SELECT
	p.`id`,
	p.`counterparty_id`,
	p.`contract_id`,
	p.`amount`,
	CASE WHEN p.`commission_mxn` > 0 OR p.`pro_net_mxn` > 0 THEN p.`commission_mxn` ELSE CAST(ROUND(p.`amount` * 0.05) AS INTEGER) END,
	CASE WHEN p.`commission_mxn` > 0 OR p.`pro_net_mxn` > 0 THEN p.`pro_net_mxn` ELSE p.`amount` - CAST(ROUND(p.`amount` * 0.05) AS INTEGER) END,
	CASE WHEN p.`status` = 'refunded_test' THEN 'reversed' ELSE 'guaranteed' END,
	'KYVA-LIQ-' || p.`reference`,
	p.`created_at`,
	p.`created_at`
FROM `payments` p
WHERE p.`kind` = 'service' AND p.`counterparty_id` IS NOT NULL AND p.`contract_id` IS NOT NULL;
