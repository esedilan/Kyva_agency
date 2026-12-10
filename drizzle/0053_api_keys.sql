-- 0053: KYVA API PÚBLICA (fase 5) — claves de API.
--
--   * api_keys: una fila por clave. El valor completo (`kyva_live_…`
--     + 32 caracteres hex) se muestra UNA sola vez al crearla y
--     NUNCA se guarda en claro: en la BD solo viven `key_prefix`
--     (los primeros 18 caracteres, para encontrar la fila candidata),
--     `key_last4` (para que el dueño la reconozca) y `key_hash`
--     (SHA-256 de `salt:clave`, con sal aleatoria por clave, como las
--     sesiones de servidor en `sessions.token_hash`). Sin la clave
--     completa no se puede reconstruir nada desde la BD.
--     scope es "read" en esta fase (solo lectura); status es
--     active | revoked. Máximo 5 claves activas por cuenta (límite
--     del servidor). Revocar no borra la fila: queda como registro
--     de auditoría y la clave deja de funcionar de inmediato.
CREATE TABLE `api_keys` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	`key_prefix` text NOT NULL,
	`key_last4` text NOT NULL,
	`key_salt` text NOT NULL,
	`key_hash` text NOT NULL,
	`scope` text DEFAULT 'read' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`last_used_at` integer,
	`created_at` integer NOT NULL,
	`revoked_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `api_keys_user_id_idx` ON `api_keys` (`user_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_keys_key_hash_idx` ON `api_keys` (`key_hash`);
