-- 0042: NDA (acuerdo de confidencialidad) con firma de ambas partes.
--
-- Hasta ahora el NDA era solo una cláusula de texto opcional
-- (contracts.include_nda): una línea que se añadía al alcance cuando
-- el cliente marcaba la casilla al contratar, sin firma de nadie.
-- Desde esta migración TODO contrato nuevo nace con NDA obligatorio:
-- contracts.nda_required = 1 y ambas partes (cliente y profesional)
-- firman el acuerdo desde el detalle del contrato (acción signNda).
--
-- nda_signatures registra cada firma con el nombre legal que la parte
-- escribió, la fecha/hora del servidor y la versión del acuerdo
-- aceptada. Dos índices únicos impiden firmar dos veces: uno por
-- (contrato, usuario) y otro por (contrato, rol) — una parte no puede
-- firmar por la otra porque el rol lo deriva el servidor del contrato,
-- nunca de lo que envía el cliente.
--
-- Contratos PREEXISTENTES: la columna nace con DEFAULT 0, así que los
-- contratos creados antes de este cambio quedan con nda_required = 0
-- ("no aplica") y su flujo normal (pagos, disputas, finalización)
-- sigue funcionando sin NDA y sin bloquearse.
ALTER TABLE `contracts` ADD COLUMN `nda_required` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `nda_signatures` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `contract_id` integer NOT NULL REFERENCES `contracts`(`id`),
  `user_id` integer NOT NULL REFERENCES `users`(`id`),
  `role` text DEFAULT '' NOT NULL,
  `legal_name` text DEFAULT '' NOT NULL,
  `agreement_version` text DEFAULT '' NOT NULL,
  `signed_at` integer NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `nda_signatures_contract_user_idx` ON `nda_signatures` (`contract_id`, `user_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `nda_signatures_contract_role_idx` ON `nda_signatures` (`contract_id`, `role`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nda_signatures_contract_idx` ON `nda_signatures` (`contract_id`);
