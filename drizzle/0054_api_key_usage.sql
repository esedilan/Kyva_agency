-- 0054: KYVA API PÚBLICA (fase 5) — contadores de uso para el
-- límite de peticiones.
--
--   * api_key_minute_usage: una fila por clave y por minuto
--     (window_start = inicio del minuto en ms). Límite: 100
--     peticiones por minuto por clave.
--   * api_key_daily_usage: una fila por clave y por día (day =
--     fecha UTC `YYYY-MM-DD`). Límite: 10,000 peticiones por día
--     por clave.
--   Los contadores se incrementan en cada llamada autenticada de
--   la API pública; al superar un límite la API responde 429 con
--   cabeceras X-RateLimit-* y Retry-After. Las filas viejas no se
--     borran en caliente: son pocas (una por minuto activo) y el
--     servidor solo lee la del minuto y la del día en curso.
CREATE TABLE `api_key_minute_usage` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`api_key_id` integer NOT NULL,
	`window_start` integer NOT NULL,
	`request_count` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`api_key_id`) REFERENCES `api_keys`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_key_minute_usage_key_window_idx` ON `api_key_minute_usage` (`api_key_id`, `window_start`);
--> statement-breakpoint
CREATE TABLE `api_key_daily_usage` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`api_key_id` integer NOT NULL,
	`day` text NOT NULL,
	`request_count` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`api_key_id`) REFERENCES `api_keys`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_key_daily_usage_key_day_idx` ON `api_key_daily_usage` (`api_key_id`, `day`);
