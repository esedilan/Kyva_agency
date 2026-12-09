-- 0040: refund requests ledger + super-admin-only refund decisions.
--
-- REFUND RULE (owner, 2026-12-08): a refund is NEVER auto-resolved.
-- When a client requests one (or a dispute resolution routes one),
-- a refund_requests row is born PENDING and Dilan gets an email with
-- the full case (folio, service, dates, amounts, commission, net,
-- reason, evidence, both parties' data, payment method, escrow state).
-- The decision (approve = 100% back to the client, both sides reversed,
-- reject = contract resumes exactly) is taken ONLY by the SUPER ADMIN
-- (/ddadmin) — a normal admin cannot approve a refund. The decision,
-- its note and its author are recorded here and in the audit log, and
-- the client and the professional see the real status (pending /
-- approved / rejected with reason), never a promise before the decision.
CREATE TABLE `refund_requests` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `contract_id` integer NOT NULL REFERENCES `contracts`(`id`),
  `requested_by` integer NOT NULL REFERENCES `users`(`id`),
  `reason` text NOT NULL DEFAULT '',
  `evidence` text NOT NULL DEFAULT '',
  `status` text DEFAULT 'pending' NOT NULL,
  `decision_note` text NOT NULL DEFAULT '',
  `decided_by` integer REFERENCES `users`(`id`),
  `decided_at` integer,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `refund_requests_contract_idx` ON `refund_requests` (`contract_id`);
--> statement-breakpoint
CREATE INDEX `refund_requests_status_idx` ON `refund_requests` (`status`);
