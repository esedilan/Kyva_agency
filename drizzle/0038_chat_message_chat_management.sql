-- 0038: KYVA CONNECT message + chat management (delete / archive /
-- delete chat) + real hero stats (no schema change for the stats:
-- they are computed from existing tables in the bootstrap action).
--
-- DELETE A MESSAGE — two scopes, both server-enforced:
-- * "for me": the message id joins the row's deleted_for_user_ids
--   JSON array; it disappears from that user's view only. The other
--   participant keeps it, byte for byte.
-- * "for everyone": only the SENDER, only for kinds text / image /
--   voice / location. The server clears the E2EE ciphertext body and
--   the payload, deletes the image/audio blob (best-effort) and stamps
--   deleted_for_all_at, so the row survives only as a tombstone
--   ("Mensaje eliminado") for both sides. Charge / offer / call cards
--   are NEVER deletable for everyone: they are the contract and call
--   record both parties rely on, so they can only be hidden for self.
-- No content is ever read to delete it: the server only ever sees
-- ciphertext and blob keys.
--
-- ARCHIVE / DELETE A CHAT — per-user state in conversation_states:
-- * archived_at: the chat leaves the inbox for an "Archivados"
--   section; nothing is deleted. A new message from either side
--   clears it (activity the user must see).
-- * deleted_at: the chat leaves the inbox AND its history hides for
--   that user; the other participant keeps everything. A new message
--   reopens it (same rule as archiving: a chat is a work channel, a
--   new message must not vanish silently).
-- * delete_protected: the delete was downgraded to a hide because the
--   pair has an active contract or pending payments/escrow — the
--   server refuses a full delete then, because contracts, charge
--   cards and receipts are evidence that must stay in Mis
--   contrataciones and in Admin's records.
ALTER TABLE `messages` ADD COLUMN `deleted_for_all_at` integer;
--> statement-breakpoint
ALTER TABLE `messages` ADD COLUMN `deleted_for_user_ids` text DEFAULT '[]' NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `conversation_states` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `user_id` integer NOT NULL,
  `conversation_id` integer NOT NULL,
  `archived_at` integer,
  `deleted_at` integer,
  `delete_protected` integer DEFAULT 0 NOT NULL,
  `created_at` integer,
  `updated_at` integer,
  FOREIGN KEY (`user_id`) REFERENCES `users` (`id`),
  FOREIGN KEY (`conversation_id`) REFERENCES `conversations` (`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `conversation_states_user_conversation_idx` ON `conversation_states` (`user_id`, `conversation_id`);
