-- 0036: suspension appeals (30-day rule) + lifetime ban list.
-- A suspension starts a 30-day clock: the suspended account keeps
-- every row (chats, services, requests, proposals, contracts, agenda,
-- files are only hidden/inactive by status gating), so an approved
-- appeal restores everything exactly. If no appeal is filed in 30
-- days — or the appeal is rejected — the account is deleted
-- permanently and its identifiers are banned for life (hashes only,
-- never plaintext). Financial/audit rows are preserved anonymized.
ALTER TABLE `users` ADD COLUMN `suspended_at` integer;
--> statement-breakpoint
ALTER TABLE `users` ADD COLUMN `suspension_reason` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `users` ADD COLUMN `appeal_deadline_at` integer;
--> statement-breakpoint
ALTER TABLE `bookings` ADD COLUMN `cancel_fee_other_held` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `suspension_appeals` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `user_id` integer,
  `kind` text DEFAULT 'suspension' NOT NULL,
  `banned_identity_id` integer,
  `contact_username` text DEFAULT '' NOT NULL,
  `contact_name` text DEFAULT '' NOT NULL,
  `contact_email` text DEFAULT '' NOT NULL,
  `email_hash` text DEFAULT '' NOT NULL,
  `suspended_at` integer,
  `appeal_deadline_at` integer,
  `status` text DEFAULT 'pending' NOT NULL,
  `appeal_text` text DEFAULT '' NOT NULL,
  `evidence_blob_keys` text DEFAULT '[]' NOT NULL,
  `decided_by` integer,
  `decided_at` integer,
  `decision_note` text DEFAULT '' NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `banned_identities` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `email_hash` text DEFAULT '' NOT NULL,
  `phone_hash` text DEFAULT '' NOT NULL,
  `identity_doc_hash` text DEFAULT '' NOT NULL,
  `banned_at` integer NOT NULL,
  `reason` text DEFAULT '' NOT NULL
);
