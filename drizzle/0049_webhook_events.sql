-- 0049: Eventos de webhook recibidos (fase 3, pagos en pruebas).
--
-- Cada evento de Stripe o PayPal que llega a /api/stripe-webhook o
-- /api/paypal-webhook se registra aquí ANTES de procesarse, con su
-- id externo como clave única. Así un reintento del proveedor (Stripe
-- reenvía un evento hasta que devolvamos 2xx; PayPal igual) nunca
-- aplica el mismo efecto dos veces: el segundo intento ve el evento
-- ya registrado y se ignora. `processed` dice si el efecto se aplicó;
-- `error` guarda el motivo cuando el evento llegó firmado pero no se
-- pudo aplicar, para que KYVA ADMIN lo revise sin perder el rastro.
CREATE TABLE IF NOT EXISTS `webhook_events` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `provider` text NOT NULL,
  `event_id` text NOT NULL,
  `event_type` text NOT NULL,
  `processed` integer DEFAULT 0 NOT NULL,
  `error` text DEFAULT '' NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `webhook_events_provider_event_unique` ON `webhook_events` (`provider`, `event_id`);
