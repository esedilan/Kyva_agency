-- 0045: Correos de transparencia a cliente y proveedor (user_emails).
--
-- Hasta ahora solo la recuperación de contraseña enviaba correo al
-- usuario; todo lo demás era solo notificación in-app + Web Push. A
-- partir de aquí cada evento que avisa a un usuario dentro de la app
-- también le escribe un correo con el mismo texto en lenguaje
-- sencillo (qué pasó, montos, fechas, folios y qué sigue), guardado
-- en user_emails con su estado de entrega (sent / queued / failed)
-- para que KYVA ADMIN pueda reenviarlo. El correo es siempre
-- best-effort: si Resend no está configurado o rechaza el envío
-- (plan gratuito sin dominio verificado), la fila queda en cola o
-- fallida y la acción principal sigue su curso sin romperse.
-- user_id 0 = destinatario sin cuenta registrada (resolución de
-- apelación de veto al correo indicado en el formulario público, y
-- confirmación de Contáctanos al correo del visitante).
CREATE TABLE IF NOT EXISTS `user_emails` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `user_id` integer DEFAULT 0 NOT NULL,
  `kind` text NOT NULL,
  `source_id` integer DEFAULT 0 NOT NULL,
  `recipient_email` text DEFAULT '' NOT NULL,
  `subject` text DEFAULT '' NOT NULL,
  `body_text` text DEFAULT '' NOT NULL,
  `reply_to` text DEFAULT '' NOT NULL,
  `status` text DEFAULT 'queued' NOT NULL,
  `error` text DEFAULT '' NOT NULL,
  `attempts` integer DEFAULT 0 NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `user_emails_user_kind_idx` ON `user_emails` (`user_id`, `kind`, `created_at`);
