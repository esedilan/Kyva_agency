CREATE TABLE `calls` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `conversation_id` integer NOT NULL REFERENCES `conversations`(`id`),
  `contract_id` integer REFERENCES `contracts`(`id`),
  `caller_id` integer NOT NULL REFERENCES `users`(`id`),
  `callee_id` integer NOT NULL REFERENCES `users`(`id`),
  `kind` text DEFAULT 'video' NOT NULL,
  `status` text DEFAULT 'ringing' NOT NULL,
  `message_id` integer,
  `started_at` integer,
  `ended_at` integer,
  `duration_sec` integer DEFAULT 0 NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `call_signals` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `call_id` integer NOT NULL REFERENCES `calls`(`id`),
  `sender_id` integer NOT NULL REFERENCES `users`(`id`),
  `type` text NOT NULL,
  `payload` text DEFAULT '' NOT NULL,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `conferences` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `call_id` integer NOT NULL REFERENCES `calls`(`id`),
  `contract_id` integer REFERENCES `contracts`(`id`),
  `conversation_id` integer NOT NULL REFERENCES `conversations`(`id`),
  `created_by_id` integer NOT NULL REFERENCES `users`(`id`),
  `other_id` integer NOT NULL REFERENCES `users`(`id`),
  `kind` text DEFAULT 'video' NOT NULL,
  `duration_sec` integer DEFAULT 0 NOT NULL,
  `source_text` text DEFAULT '' NOT NULL,
  `source_kind` text DEFAULT 'transcript' NOT NULL,
  `summary` text DEFAULT '' NOT NULL,
  `agreements` text DEFAULT '[]' NOT NULL,
  `decisions` text DEFAULT '[]' NOT NULL,
  `next_steps` text DEFAULT '[]' NOT NULL,
  `topics` text DEFAULT '[]' NOT NULL,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `calls_callee_status_idx` ON `calls` (`callee_id`, `status`);
--> statement-breakpoint
CREATE INDEX `call_signals_call_idx` ON `call_signals` (`call_id`, `id`);
--> statement-breakpoint
CREATE INDEX `conferences_contract_idx` ON `conferences` (`contract_id`);
