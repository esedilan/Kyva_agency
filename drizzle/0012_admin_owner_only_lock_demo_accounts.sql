ALTER TABLE `users` ADD COLUMN `username` text DEFAULT '' NOT NULL;
--> statement-breakpoint
UPDATE `users` SET `username` = 'dilan.admin', `name` = 'Dilan' WHERE `account_type` = 'admin';
--> statement-breakpoint
UPDATE `users` SET `password_hash` = 'locked$admin-setup-required' WHERE `email` LIKE '%@catalogo.kyva.agency' OR `email` IN ('demo.cliente@kyva.agency', 'demo.pro@kyva.agency');
--> statement-breakpoint
UPDATE `users` SET `password_hash` = 'locked$admin-setup-required', `must_change_password` = 1 WHERE `account_type` = 'admin';
--> statement-breakpoint
INSERT INTO `app_settings` (`key`, `value`, `updated_at`) VALUES ('admin_activation_code_hash', '31ba9a886bbfcb967545cd1be702a7faf66830e0d32e00277dcb3b054706287d', 0) ON CONFLICT(`key`) DO NOTHING;
