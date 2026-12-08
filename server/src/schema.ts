// KYVA AGENCY — data model.
// One account, dual role: every user can act as client and as professional.
// A user may own one professional profile; everything else hangs off users.

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

const ts = (name: string) =>
  integer(name, { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date());

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  // Sign-in username, only set on the KYVA ADMIN account ("dilan.admin"):
  // the administrator enters exclusively through the /admin route with
  // this username, never through the public email login.
  username: text("username").notNull().default(""),
  passwordHash: text("password_hash").notNull(),
  phone: text("phone").notNull().default(""),
  accountType: text("account_type", {
    enum: ["client", "professional", "company", "admin"],
  })
    .notNull()
    .default("client"),
  location: text("location").notNull().default(""),
  status: text("status", { enum: ["active", "suspended"] })
    .notNull()
    .default("active"),
  emailVerified: integer("email_verified", { mode: "boolean" })
    .notNull()
    .default(false),
  phoneVerified: integer("phone_verified", { mode: "boolean" })
    .notNull()
    .default(false),
  // Appearance + language preferences (synced across devices when signed in).
  // New accounts start in LIGHT mode: the site's default for a first-time
  // visitor is light; "auto" only applies when the user picks it.
  themePref: text("theme_pref", { enum: ["auto", "light", "dark"] })
    .notNull()
    .default("light"),
  // KYVA CONNECT end-to-end encryption: the account's PUBLIC key (ECDH
  // P-256, JWK JSON). The matching private key never leaves the user's
  // device — it is generated and kept in the browser — so the server
  // only ever stores ciphertext plus this public key and cannot read
  // message bodies.
  chatPublicKey: text("chat_public_key").notNull().default(""),
  // KYVA CONNECT key backup: the account's private key wrapped
  // (AES-GCM) with a key derived on the client from the account
  // password (PBKDF2). The server stores only this ciphertext bundle —
  // it cannot unwrap it — and a new device that signs in with the
  // password restores the same key pair, so the full encrypted history
  // stays readable and editable across devices.
  chatKeyBackup: text("chat_key_backup").notNull().default(""),
  // New-user AI tour: NULL until the account finishes (or skips) the
  // guided tour. Accounts that existed before the tour shipped were
  // stamped with their creation date by the migration, so the tour is
  // only ever offered to genuinely new accounts.
  tourCompletedAt: integer("tour_completed_at", { mode: "timestamp_ms" }),
  langPref: text("lang_pref", { enum: ["es", "en"] })
    .notNull()
    .default("es"),
  // Profile photo uploaded by the user (owned blob; empty = monogram avatar).
  avatarBlobKey: text("avatar_blob_key").notNull().default(""),
  // KYVA WALLET client balance in MXN: credited from deposits net of the
  // 2% deposit fee. Informational ledger balance in test mode.
  walletBalanceMxn: integer("wallet_balance_mxn").notNull().default(0),
  // Forced password setup: true while the account has NO usable password
  // (its stored hash is a locked sentinel that verifies nothing). The
  // KYVA ADMIN account ships in this state — there is no default admin
  // password — and the owner must set a new strong password through the
  // one-time setup flow before the account can sign in at all.
  mustChangePassword: integer("must_change_password", { mode: "boolean" })
    .notNull()
    .default(false),
  createdAt: ts("created_at"),
});

export const categories = sqliteTable("categories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  blurb: text("blurb").notNull().default(""),
  icon: text("icon").notNull().default("briefcase"),
});

export const profiles = sqliteTable("profiles", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  businessName: text("business_name").notNull().default(""),
  headline: text("headline").notNull().default(""),
  category: text("category").notNull().default(""),
  specialties: text("specialties").notNull().default(""), // comma separated
  bio: text("bio").notNull().default(""),
  location: text("location").notNull().default(""),
  modality: text("modality", { enum: ["presencial", "remoto", "ambos"] })
    .notNull()
    .default("ambos"),
  priceFrom: integer("price_from").notNull().default(0), // MXN
  yearsExperience: integer("years_experience").notNull().default(0),
  availableToday: integer("available_today", { mode: "boolean" })
    .notNull()
    .default(false),
  // KYVA LIVE availability state, set by the professional.
  availabilityStatus: text("availability_status", {
    enum: ["disponible", "ocupado", "no_disponible", "pronto"],
  })
    .notNull()
    .default("disponible"),
  // Stripe Connect payout account (KYVA PAY provider). Empty until the
  // professional completes Stripe-hosted onboarding; KYVA never stores
  // card or bank-account numbers — Stripe holds them.
  stripeAccountId: text("stripe_account_id").notNull().default(""),
  payoutsEnabled: integer("payouts_enabled", { mode: "boolean" })
    .notNull()
    .default(false),
  payoutRequestedAt: integer("payout_requested_at", { mode: "timestamp_ms" }),
  // Typical response time, free text set by the professional (e.g. "1 h").
  // Only shown when the professional actually provided it.
  responseTime: text("response_time").notNull().default(""),
  // Profile banner uploaded by the professional (owned blob; empty =
  // category cover art is used on the public profile instead).
  bannerBlobKey: text("banner_blob_key").notNull().default(""),
  // KYVA VIP: granted only by KYVA ADMIN to service providers.
  isVip: integer("is_vip", { mode: "boolean" }).notNull().default(false),
  identityVerified: integer("identity_verified", { mode: "boolean" })
    .notNull()
    .default(false),
  credentialsReviewed: integer("credentials_reviewed", { mode: "boolean" })
    .notNull()
    .default(false),
  socialLinks: text("social_links").notNull().default(""),
  createdAt: ts("created_at"),
});

export const services = sqliteTable("services", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  profileId: integer("profile_id")
    .notNull()
    .references(() => profiles.id),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  price: integer("price").notNull().default(0), // MXN
  deliveryTime: text("delivery_time").notNull().default(""),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: ts("created_at"),
});

export const requests = sqliteTable("requests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientId: integer("client_id")
    .notNull()
    .references(() => users.id),
  title: text("title").notNull(),
  category: text("category").notNull(),
  specialty: text("specialty").notNull().default(""),
  description: text("description").notNull().default(""),
  budget: integer("budget").notNull().default(0), // MXN, 0 = a cotizar
  location: text("location").notNull().default(""),
  modality: text("modality", { enum: ["presencial", "remoto", "ambos"] })
    .notNull()
    .default("ambos"),
  urgency: text("urgency", { enum: ["baja", "media", "alta"] })
    .notNull()
    .default("media"),
  desiredDate: text("desired_date").notNull().default(""),
  status: text("status", {
    enum: ["open", "in_progress", "closed", "removed"],
  })
    .notNull()
    .default("open"),
  createdAt: ts("created_at"),
});

export const proposals = sqliteTable("proposals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  requestId: integer("request_id")
    .notNull()
    .references(() => requests.id),
  professionalId: integer("professional_id")
    .notNull()
    .references(() => users.id),
  serviceName: text("service_name").notNull(),
  description: text("description").notNull().default(""),
  scope: text("scope").notNull().default(""),
  price: integer("price").notNull(),
  deliveryTime: text("delivery_time").notNull().default(""),
  deliverables: text("deliverables").notNull().default(""),
  terms: text("terms").notNull().default(""),
  status: text("status", {
    enum: ["sent", "accepted", "rejected", "changes_requested"],
  })
    .notNull()
    .default("sent"),
  createdAt: ts("created_at"),
});

export const conversations = sqliteTable("conversations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientId: integer("client_id")
    .notNull()
    .references(() => users.id),
  professionalId: integer("professional_id")
    .notNull()
    .references(() => users.id),
  requestId: integer("request_id").references(() => requests.id),
  contractId: integer("contract_id"),
  createdAt: ts("created_at"),
});

export const messages = sqliteTable("messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  conversationId: integer("conversation_id")
    .notNull()
    .references(() => conversations.id),
  senderId: integer("sender_id")
    .notNull()
    .references(() => users.id),
  body: text("body").notNull(),
  // Message kind: plain E2EE text, an image (blob below, body holds the
  // encrypted caption), a service offer card or a charge card (both
  // carry their public catalog/contract data in `payload` JSON — the
  // body still travels E2EE-encrypted as the card's label).
  kind: text("kind", { enum: ["text", "image", "service", "charge"] })
    .notNull()
    .default("text"),
  imageBlobKey: text("image_blob_key").notNull().default(""),
  payload: text("payload").notNull().default(""),
  // Set when the sender edits the message; the new body replaces the
  // old ciphertext and both sides converge on the next poll.
  editedAt: integer("edited_at", { mode: "timestamp_ms" }),
  readAt: integer("read_at", { mode: "timestamp_ms" }),
  createdAt: ts("created_at"),
});

export const favorites = sqliteTable("favorites", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  profileId: integer("profile_id")
    .notNull()
    .references(() => profiles.id),
  createdAt: ts("created_at"),
});

export const contracts = sqliteTable("contracts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  proposalId: integer("proposal_id").references(() => proposals.id),
  clientId: integer("client_id")
    .notNull()
    .references(() => users.id),
  professionalId: integer("professional_id")
    .notNull()
    .references(() => users.id),
  title: text("title").notNull(),
  scope: text("scope").notNull().default(""),
  amount: integer("amount").notNull(), // MXN agreed fees
  status: text("status", {
    enum: [
      "pending_payment",
      "paid",
      "in_progress",
      "delivered",
      "completed",
      "cancelled",
      "refund_requested",
      "refunded",
      "disputed",
    ],
  })
    .notNull()
    .default("pending_payment"),
  // Status the contract had when a refund was requested (paid /
  // in_progress / delivered). KYVA ADMIN restores it verbatim when a
  // refund request is rejected, so a rejected refund never corrupts the
  // contract's lifecycle. Empty outside the refund flow.
  refundFromStatus: text("refund_from_status").notNull().default(""),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

export const payments = sqliteTable("payments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  counterpartyId: integer("counterparty_id").references(() => users.id),
  kind: text("kind", { enum: ["service", "subscription"] }).notNull(),
  contractId: integer("contract_id").references(() => contracts.id),
  plan: text("plan").notNull().default(""),
  amount: integer("amount").notNull(), // MXN
  method: text("method", { enum: ["card", "spei"] })
    .notNull()
    .default("card"),
  // KYVA PAY runs in a clearly labeled test environment until the chosen
  // provider (Stripe Connect) is connected with the owner's account.
  status: text("status", {
    enum: ["confirmed_test", "refunded_test", "failed_test"],
  })
    .notNull()
    .default("confirmed_test"),
  reference: text("reference").notNull(),
  // Revenue split recorded at payment time (Stripe Connect model):
  // service contracts → 5% platform commission for KYVA, 95% net to the
  // professional; subscriptions → 100% to KYVA (commission = full amount).
  commissionMxn: integer("commission_mxn").notNull().default(0),
  proNetMxn: integer("pro_net_mxn").notNull().default(0),
  createdAt: ts("created_at"),
});

// ---------- Provider settlements (liquidaciones garantizadas) ----------
// The guarantee ledger behind "el dinero le cae sí o sí al proveedor":
// EVERY confirmed contract payment creates exactly one settlement row in
// the same flow, in the professional's name, for exactly the 95% net
// (gross − KYVA's 5% commission). The row is born `guaranteed` — the
// obligation exists from the second the client pays and is what KYVA
// WALLET and KYVA ADMIN read — and it can only leave that state by an
// approved refund (`reversed`), which is also the only event that
// reverses the payment itself. In KYVA PAY test mode the settlement is
// a recorded, folio-bearing obligation; in live mode the same row maps
// 1:1 to the Stripe Connect destination transfer of the same net amount
// to the professional's own bank account.

export const payouts = sqliteTable("payouts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  paymentId: integer("payment_id")
    .notNull()
    .unique()
    .references(() => payments.id),
  professionalId: integer("professional_id")
    .notNull()
    .references(() => users.id),
  contractId: integer("contract_id")
    .notNull()
    .references(() => contracts.id),
  grossMxn: integer("gross_mxn").notNull(), // full contract amount paid
  commissionMxn: integer("commission_mxn").notNull().default(0), // KYVA 5%
  netMxn: integer("net_mxn").notNull().default(0), // professional 95% — the guaranteed amount
  status: text("status", { enum: ["guaranteed", "reversed"] })
    .notNull()
    .default("guaranteed"),
  reference: text("reference").notNull(), // settlement folio (KYVA-LIQ-…)
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- Security: auth event log for rate limiting / anti-bot ----------

export const securityEvents = sqliteTable("security_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull(),
  kind: text("kind", {
    enum: ["login_fail", "login_ok", "register", "honeypot"],
  }).notNull(),
  createdAt: ts("created_at"),
});

export const subscriptions = sqliteTable("subscriptions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  plan: text("plan", { enum: ["client", "professional"] }).notNull(),
  status: text("status", { enum: ["active", "cancelled", "past_due"] })
    .notNull()
    .default("active"),
  priceMxn: integer("price_mxn").notNull().default(50),
  startedAt: ts("started_at"),
  currentPeriodEnd: integer("current_period_end", {
    mode: "timestamp_ms",
  }).notNull(),
  createdAt: ts("created_at"),
});

export const reviews = sqliteTable("reviews", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  contractId: integer("contract_id")
    .notNull()
    .references(() => contracts.id),
  clientId: integer("client_id")
    .notNull()
    .references(() => users.id),
  professionalId: integer("professional_id")
    .notNull()
    .references(() => users.id),
  quality: integer("quality").notNull(),
  communication: integer("communication").notNull(),
  professionalism: integer("professionalism").notNull(),
  punctuality: integer("punctuality").notNull(),
  comment: text("comment").notNull().default(""),
  response: text("response").notNull().default(""),
  createdAt: ts("created_at"),
});

export const notifications = sqliteTable("notifications", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  kind: text("kind").notNull(),
  text: text("text").notNull(),
  read: integer("read", { mode: "boolean" }).notNull().default(false),
  createdAt: ts("created_at"),
});

export const verifications = sqliteTable("verifications", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  kind: text("kind", {
    enum: ["identity", "credentials", "documents"],
  }).notNull(),
  detail: text("detail").notNull().default(""),
  // Cédula profesional attached by the provider (owned blob). A
  // "credentials" verification without it is auto-rejected: KYVA VERIFIED
  // for providers means a proven professional license.
  cedulaBlobKey: text("cedula_blob_key").notNull().default(""),
  cedulaNumber: text("cedula_number").notNull().default(""),
  // Review outcome note (admin decision or automatic rejection reason).
  reviewNote: text("review_note").notNull().default(""),
  status: text("status", { enum: ["pending", "approved", "rejected"] })
    .notNull()
    .default("pending"),
  createdAt: ts("created_at"),
});

// ---------- KYVA WALLET: client deposits (2% deposit fee) ----------
// Depositing into KYVA WALLET charges a transparent 2% fee on the gross
// amount; the net is what lands in the client's wallet balance. KYVA PAY
// test mode: rows are test records, no real money moves.

export const walletDeposits = sqliteTable("wallet_deposits", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  grossMxn: integer("gross_mxn").notNull(), // amount the client deposits
  feeMxn: integer("fee_mxn").notNull().default(0), // 2% of gross, to KYVA
  netMxn: integer("net_mxn").notNull().default(0), // credited to the wallet
  method: text("method", { enum: ["card", "spei"] })
    .notNull()
    .default("card"),
  status: text("status", { enum: ["confirmed_test"] })
    .notNull()
    .default("confirmed_test"),
  reference: text("reference").notNull(),
  createdAt: ts("created_at"),
});

// ---------- KYVA BOOKING ----------

export const bookings = sqliteTable("bookings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientId: integer("client_id")
    .notNull()
    .references(() => users.id),
  professionalId: integer("professional_id")
    .notNull()
    .references(() => users.id),
  profileId: integer("profile_id").references(() => profiles.id),
  serviceId: integer("service_id").references(() => services.id),
  date: text("date").notNull().default(""), // YYYY-MM-DD, event-local
  time: text("time").notNull().default(""), // HH:MM, event-local
  durationMin: integer("duration_min").notNull().default(60),
  modality: text("modality", { enum: ["presencial", "remoto"] })
    .notNull()
    .default("remoto"),
  note: text("note").notNull().default(""),
  status: text("status", {
    enum: ["pending", "confirmed", "rescheduled", "cancelled", "completed"],
  })
    .notNull()
    .default("pending"),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- KYVA INSIGHTS: real profile view events ----------

export const profileViews = sqliteTable("profile_views", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  profileId: integer("profile_id")
    .notNull()
    .references(() => profiles.id),
  viewerId: integer("viewer_id"), // null = anonymous visitor
  createdAt: ts("created_at"),
});

// ---------- KYVA WORKSPACE: tasks + deliverables per contract ----------

export const projectTasks = sqliteTable("project_tasks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  contractId: integer("contract_id")
    .notNull()
    .references(() => contracts.id),
  authorId: integer("author_id")
    .notNull()
    .references(() => users.id),
  title: text("title").notNull(),
  done: integer("done", { mode: "boolean" }).notNull().default(false),
  createdAt: ts("created_at"),
});

export const projectDeliverables = sqliteTable("project_deliverables", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  contractId: integer("contract_id")
    .notNull()
    .references(() => contracts.id),
  authorId: integer("author_id")
    .notNull()
    .references(() => users.id),
  title: text("title").notNull(),
  note: text("note").notNull().default(""),
  status: text("status", {
    enum: ["pending", "delivered", "approved", "changes_requested"],
  })
    .notNull()
    .default("pending"),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- KYVA RESOLVE: dispute cases ----------

export const disputes = sqliteTable("disputes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  contractId: integer("contract_id")
    .notNull()
    .references(() => contracts.id),
  reporterId: integer("reporter_id")
    .notNull()
    .references(() => users.id),
  reason: text("reason").notNull(),
  evidence: text("evidence").notNull().default(""),
  status: text("status", { enum: ["open", "in_review", "resolved"] })
    .notNull()
    .default("open"),
  resolution: text("resolution").notNull().default(""),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

export const reports = sqliteTable("reports", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  reporterId: integer("reporter_id")
    .notNull()
    .references(() => users.id),
  targetType: text("target_type").notNull(),
  targetId: integer("target_id").notNull(),
  reason: text("reason").notNull(),
  status: text("status", { enum: ["open", "resolved", "dismissed"] })
    .notNull()
    .default("open"),
  createdAt: ts("created_at"),
});

// ---------- Anti-abuse: per-actor write rate-limit events ----------
// Every spam-prone write action (requests, proposals, conversations,
// reviews, reports, verifications, bookings) records one event here;
// when an actor exceeds the action's budget inside its window the write
// is rejected and the event is flagged blocked=1, so KYVA ADMIN can see
// real attack / bot pressure instead of guessing.

// ---------- KYVA SUPPORT: sponsorships, collaborations, donations ----------
// One public door for everyone who wants to back KYVA: companies that
// sponsor the platform, partners who collaborate, and people who donate
// voluntarily. Sponsorships/collaborations arrive as inquiries that KYVA
// ADMIN reviews (pending → active/declined/completed); donations are
// recorded immediately through KYVA PAY in labeled test mode. Sponsorship
// NEVER buys search ranking, reviews or KYVA VERIFIED — that rule is
// stated publicly on the support page and enforced by design: nothing in
// this table is read by search, ranking or verification code.

export const supportEntries = sqliteTable("support_entries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind", {
    enum: ["sponsorship", "collaboration", "donation"],
  }).notNull(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  organization: text("organization").notNull().default(""),
  // Sponsorship tier (empty for collaborations and donations).
  tier: text("tier", { enum: ["aliado", "impulsor", "principal", ""] })
    .notNull()
    .default(""),
  // MXN: the tier's monthly price for sponsorships, the donated amount
  // for donations, 0 for collaborations.
  amountMxn: integer("amount_mxn").notNull().default(0),
  message: text("message").notNull().default(""),
  // Donations only: may KYVA show this donor's name on the public wall?
  donorPublic: integer("donor_public", { mode: "boolean" })
    .notNull()
    .default(true),
  status: text("status", {
    enum: ["pending", "active", "declined", "completed"],
  })
    .notNull()
    .default("pending"),
  // KYVA PAY test-mode reference for donations (empty otherwise).
  reference: text("reference").notNull().default(""),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

export const abuseEvents = sqliteTable("abuse_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  actorKey: text("actor_key").notNull(), // "user:<id>" or "email:<addr>"
  kind: text("kind").notNull(),
  blocked: integer("blocked", { mode: "boolean" }).notNull().default(false),
  createdAt: ts("created_at"),
});

// ---------- Platform settings (owner-managed key/value) ----------
// Deployment configuration the owner controls from KYVA ADMIN — today
// the Google OAuth client (id + secret) that turns Google sign-in on.
// The secret is write-only through the API: no action ever returns it.

export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull().default(""),
  updatedAt: ts("updated_at"),
});
