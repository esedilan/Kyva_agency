-- 0052: KYVA CONCURSOS — liquidación del premio en escrow.
--
--   * contest_settlements: espejo de payouts para concursos. Una fila
--     por concurso premiado, a nombre del ganador, por el 95% neto del
--     premio (base, sin IVA). Nace `held` con el pago del premio y pasa
--     a `guaranteed` al elegir ganador; `reversed` solo cuando el premio
--     se reembolsa al cliente. El ganador la RECLAMA a su KYVA WALLET
--     (claimed_at, una sola vez) y desde ahí la retira a su banco, igual
--     que las liquidaciones de contratos (0050). reference es el folio
--     KYVA-LIQ-…; stripe_transfer_id queda para el rail de Stripe
--     Connect en vivo (fase 3), vacío en modo de pruebas. payment_id NO
--     es único: si KYVA ADMIN reasigna el premio en una disputa, la
--     liquidación vieja se revierte y nace una nueva sobre el MISMO
--     pago (el cliente pagó una sola vez); la vigente es la de estado
--     guaranteed.
--   * payments.contest_id: el concurso que este pago premió (kind
--     "contest"); NULL en pagos de contratos y membresías. El kind
--     "contest" es nuevo a nivel de aplicación (SQLite no restringe el
--     texto); la columna es la que une pago y concurso.
CREATE TABLE `contest_settlements` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`payment_id` integer NOT NULL,
	`contest_id` integer NOT NULL,
	`professional_id` integer NOT NULL,
	`gross_mxn` integer NOT NULL,
	`commission_mxn` integer DEFAULT 0 NOT NULL,
	`net_mxn` integer DEFAULT 0 NOT NULL,
	`base_mxn` real DEFAULT 0 NOT NULL,
	`iva_mxn` real DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'held' NOT NULL,
	`reference` text NOT NULL,
	`stripe_transfer_id` text DEFAULT '' NOT NULL,
	`claimed_at` integer,
	`withdrawal_id` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`payment_id`) REFERENCES `payments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`contest_id`) REFERENCES `contests`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`professional_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `payments` ADD COLUMN `contest_id` integer;
