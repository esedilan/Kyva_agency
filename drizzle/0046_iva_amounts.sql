-- 0046: Montos de IVA (16%) guardados en el ledger (iva_amounts).
--
-- Regla del dueño: a todo lo que se cobra se le agrega el 16% de IVA.
-- Hasta ahora el IVA no existía en ningún lado: los pagos guardaban
-- solo el monto y el reparto 95/5. A partir de aquí cada cobro guarda
-- su desglose para que la contabilidad y el CFDI nunca tengan que
-- re-derivarlo:
--   * payments: `amount` pasa a ser el TOTAL que pagó el cliente.
--     Contratos: el precio acordado es la BASE y el IVA se suma
--     (total = base x 1.16; ej. $1,500 -> total $1,740, IVA $240).
--     Membresías: el precio mostrado es el FINAL con IVA incluido
--     (base = total / 1.16; ej. $75 -> base $64.66 + IVA $10.34).
--     El reparto 95/5 se calcula siempre SOBRE LA BASE, sin IVA.
--   * payouts: la liquidación sigue siendo sobre la base (95% de la
--     base); iva_mxn queda registrado para el ledger de impuestos.
--   * subscriptions: price_mxn es el precio final con IVA incluido;
--     solo la base es ingreso de KYVA, el IVA es impuesto (SAT).
--     Las membresías activas existentes NO se reprecian: los precios
--     nuevos ($75/$75/$120) aplican solo a compras nuevas.
--   * wallet_deposits: el cargo del 2% lleva IVA encima
--     (ej. depósito $1,000 -> cargo $20 + IVA $3.20 = $23.20
--     descontados, $976.80 acreditados).
--   * invoices: el CFDI guarda base + IVA + total del pago.
--   * support_entries: los patrocinios llevan IVA encima
--     (base + IVA = total); las donaciones voluntarias NO llevan IVA
--     porque no son una venta (iva_mxn = 0).
-- Las columnas nuevas son REAL (no integer) porque el desglose de un
-- precio final puede llevar centavos ($75 -> $64.66 + $10.34).
-- Filas viejas (pre-0046) quedan en 0/0 y el código las lee con
-- fallback al monto guardado, que en ese entonces era la base sin IVA.
ALTER TABLE `payments` ADD COLUMN `base_mxn` real DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `payments` ADD COLUMN `iva_mxn` real DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `payouts` ADD COLUMN `base_mxn` real DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `payouts` ADD COLUMN `iva_mxn` real DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `subscriptions` ADD COLUMN `base_mxn` real DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `subscriptions` ADD COLUMN `iva_mxn` real DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `wallet_deposits` ADD COLUMN `fee_iva_mxn` real DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `wallet_deposits` ADD COLUMN `total_fee_mxn` real DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `invoices` ADD COLUMN `base_mxn` real DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `invoices` ADD COLUMN `iva_mxn` real DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `support_entries` ADD COLUMN `iva_mxn` real DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `support_entries` ADD COLUMN `total_mxn` real DEFAULT 0 NOT NULL;
