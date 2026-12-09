-- 0037: one-time activation code (HASH ONLY) for the DÍA super admin
-- account (dia.admin). The plaintext code is NEVER stored anywhere:
-- only its SHA-256 hash lives here, exactly like the admin
-- (admin_activation_code_hash) and CEO (superadmin_activation_code_hash)
-- codes. The account row itself is seeded in code (seedCatalog), like
-- dilan.admin / dilan.ceo; this migration only plants the code hash so
-- the account can be activated once from /ddadmin, after which the hash
-- is wiped and the code can never be used again.
INSERT INTO `app_settings` (`key`, `value`, `updated_at`) VALUES ('dia_admin_activation_code_hash', '022f054448a7fc4147392c8958b63e4d7803827a169edafc7c32a9d69e8ff2e9', 0) ON CONFLICT(`key`) DO NOTHING;
