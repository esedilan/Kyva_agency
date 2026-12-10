-- 0048: Retiros wallet -> banco (fase 3, pagos en pruebas).
--
-- Un retiro mueve dinero YA acreditado en la wallet del usuario
-- (saldo de depósitos netos, liquidaciones garantizadas, recompensas)
-- hacia su banco: por Stripe Connect (transferencia a su cuenta
-- conectada) o por PayPal Payouts (a su email de PayPal, sandbox).
--   * amount_mxn es BASE (sin IVA): el retiro no lleva IVA encima
--     ni descuenta IVA; el IVA de cada cobro ya quedó registrado
--     aparte como pasivo de impuestos (migración 0046).
--   * El saldo se DEBITA al aprobar (no al solicitar): mientras está
--     en `requested` el dinero sigue en la wallet y el usuario puede
--     cancelarlo. Si la transferencia externa falla, se RE-ACREDITA
--     el monto completo (el estado `failed` nunca pierde dinero).
--   * idempotency_key es único: un reintento del mismo retiro (doble
--     tap, reintento tras un 500) devuelve la fila original en vez
--     de abrir un segundo retiro.
--   * external_reference guarda el id externo (tr_... de Stripe o el
--     batch id de PayPal) para conciliar con el webhook.
-- Estados: requested -> approved -> processing -> paid | failed;
-- requested -> rejected | cancelled. Solo KYVA ADMIN aprueba o
-- rechaza (reviewed_by / reviewed_at / review_note = auditoría).
CREATE TABLE IF NOT EXISTS `withdrawals` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `user_id` integer NOT NULL,
  `amount_mxn` integer NOT NULL,
  `method` text NOT NULL,
  `destination` text DEFAULT '' NOT NULL,
  `status` text DEFAULT 'requested' NOT NULL,
  `reference` text NOT NULL,
  `idempotency_key` text NOT NULL,
  `external_reference` text DEFAULT '' NOT NULL,
  `failure_reason` text DEFAULT '' NOT NULL,
  `review_note` text DEFAULT '' NOT NULL,
  `reviewed_by` integer,
  `reviewed_at` integer,
  `paid_at` integer,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  FOREIGN KEY (`user_id`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `withdrawals_idempotency_key_unique` ON `withdrawals` (`idempotency_key`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `withdrawals_user_id_idx` ON `withdrawals` (`user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `withdrawals_status_idx` ON `withdrawals` (`status`);
