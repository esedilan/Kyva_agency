-- 0039: saved-search alerts fix + smart recommendations + story client
-- tags + chat presence + notification links + likes/saves.
--
-- PRIORITY 1 — "Guardar esta búsqueda" must work even with NO filters:
-- an empty search is now a valid saved search meaning "any new
-- professional" (server no longer rejects empty criteria; the client no
-- longer disables the button when the search is blank). The match
-- functions already treat empty criteria as "matches everything".
--
-- SMART RECOMMENDATIONS — when a contract completes, the client gets
-- recommendations for OTHER professionals in the same category
-- (recommendations table, one live row per client/professional pair,
-- dismissable). Generated on completion and lazily backfilled when the
-- client opens their recommendations, so clients with older completed
-- contracts get them too.
--
-- STORY CLIENT TAGS — success_stories.tagged_client_id: the client of
-- one of the author's completed contracts, tagged when the case is
-- published. The client is notified with a direct link to the case.
--
-- CHAT PRESENCE — users.last_seen_at is stamped by the heartbeat action
-- (client sends it while signed in) and on sign-in. Online = seen in
-- the last 120 s; otherwise the last-seen time, or "Ausente" when never
-- seen. No fake "En vivo" dot anymore.
--
-- NOTIFICATION LINKS — notifications.link carries a compact route token
-- ("story:12", "professional:5", "chat:3", "explore:") so a notification
-- can take the user straight to what it is about.
--
-- LIKES & SAVES — saved_items: a user saves stories and services
-- (profiles keep the existing favorites table). One row per
-- (user, kind, target); likes keep living in success_story_likes.
ALTER TABLE `users` ADD COLUMN `last_seen_at` integer;
--> statement-breakpoint
ALTER TABLE `success_stories` ADD COLUMN `tagged_client_id` integer REFERENCES `users`(`id`);
--> statement-breakpoint
ALTER TABLE `notifications` ADD COLUMN `link` text DEFAULT '' NOT NULL;
--> statement-breakpoint
CREATE TABLE `recommendations` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `user_id` integer NOT NULL REFERENCES `users`(`id`),
  `professional_id` integer NOT NULL REFERENCES `users`(`id`),
  `category` text NOT NULL DEFAULT '',
  `contract_id` integer REFERENCES `contracts`(`id`),
  `status` text DEFAULT 'new' NOT NULL,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `recommendations_user_status_idx` ON `recommendations` (`user_id`, `status`);
--> statement-breakpoint
CREATE TABLE `saved_items` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `user_id` integer NOT NULL REFERENCES `users`(`id`),
  `kind` text NOT NULL,
  `target_id` integer NOT NULL,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `saved_items_user_kind_target_idx` ON `saved_items` (`user_id`, `kind`, `target_id`);
--> statement-breakpoint
CREATE INDEX `saved_items_user_idx` ON `saved_items` (`user_id`);
