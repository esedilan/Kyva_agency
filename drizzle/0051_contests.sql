-- 0051: KYVA CONCURSOS (fase 4) — concursos con premio, entradas y comentarios.
--
-- Un concurso es un proyecto con premio: el cliente publica qué necesita
-- (ej. diseñar un logo) con premio en dinero, categoría, fecha límite y
-- reglas claras; los profesionales participan con entradas y el cliente
-- elige una ganadora. El premio se cobra al publicar y queda retenido en
-- KYVA ESCROW (ver 0052: la liquidación vive en contest_settlements,
-- espejo de payouts, porque payouts exige contract_id y un concurso no
-- es un contrato).
--   * contests: el concurso. status: draft (creado, premio sin pagar) ->
--     open (premio en escrow, entradas abiertas) -> judging (fecha límite
--     cumplida o cierre anticipado) -> awarded | cancelled /
--     closed_no_winner. in_review = la moderación automática lo marcó y
--     KYVA ADMIN aún no decide (no aparece en el tablero público).
--     moderation_status sigue el patrón de KYVA STORIES (passed /
--     flagged / blocked). escrow_status: none -> held -> released |
--     refunded. prize_mxn es la BASE: el IVA del 16% se cobra encima
--     al pagar, como en los contratos (0046); el reparto es 95/5.
--   * contest_entries: una participación por fila. Máximo 3 por
--     profesional y concurso (límite del servidor). status submitted /
--     flagged / rejected / removed / winner / not_selected; la
--     moderación oculta las flagged al cliente hasta que ADMIN aprueba.
--   * contest_comments: comentarios y pedidos de revisión del cliente
--     sobre una entrada (kind comment | revision_request).
CREATE TABLE `contests` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`client_id` integer NOT NULL,
	`title` text NOT NULL,
	`category` text NOT NULL,
	`specialty` text DEFAULT '' NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`rules` text DEFAULT '' NOT NULL,
	`prize_mxn` integer NOT NULL,
	`deadline_at` integer NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`moderation_status` text DEFAULT 'passed' NOT NULL,
	`moderation_reason` text DEFAULT '' NOT NULL,
	`escrow_status` text DEFAULT 'none' NOT NULL,
	`payment_id` integer,
	`winner_entry_id` integer,
	`winner_id` integer,
	`close_reason` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payment_id`) REFERENCES `payments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`winner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `contest_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`contest_id` integer NOT NULL,
	`professional_id` integer NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`image_blob_key` text DEFAULT '' NOT NULL,
	`image_mime` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'submitted' NOT NULL,
	`moderation_status` text DEFAULT 'passed' NOT NULL,
	`moderation_reason` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`contest_id`) REFERENCES `contests`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`professional_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `contest_comments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`contest_id` integer NOT NULL,
	`entry_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`kind` text DEFAULT 'comment' NOT NULL,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`contest_id`) REFERENCES `contests`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`entry_id`) REFERENCES `contest_entries`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
