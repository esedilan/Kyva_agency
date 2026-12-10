// KYVA AGENCY — data model.
// One account, dual role: every user can act as client and as professional.
// A user may own one professional profile; everything else hangs off users.

import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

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
  // Super admin (CEO): the account is a normal "admin" account PLUS
  // this flag. It keeps every /admin power and exclusively gains the
  // /ddadmin powers over admin accounts (activate / deactivate /
  // delete). No normal admin action may touch an admin account.
  isSuperAdmin: integer("is_super_admin", { mode: "boolean" })
    .notNull()
    .default(false),
  passwordHash: text("password_hash").notNull(),
  phone: text("phone").notNull().default(""),
  accountType: text("account_type", {
    enum: ["client", "professional", "company", "admin"],
  })
    .notNull()
    .default("client"),
  location: text("location").notNull().default(""),
  status: text("status", { enum: ["active", "suspended", "deleted"] })
    .notNull()
    .default("active"),
  // Suspension + 30-day appeal (owner rule, 2026-12-08): when an
  // account is suspended, suspendedAt starts the clock and
  // appealDeadlineAt is suspendedAt + 30 days. Nothing is deleted
  // during those 30 days — everything is only hidden/inactive by
  // status gating — so an approved appeal restores the account
  // exactly as it was. suspensionReason is shown to the user.
  suspendedAt: integer("suspended_at", { mode: "timestamp_ms" }),
  suspensionReason: text("suspension_reason").notNull().default(""),
  appealDeadlineAt: integer("appeal_deadline_at", { mode: "timestamp_ms" }),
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
  // KYVA CONNECT presence: last time the account was seen active (the
  // client heartbeats while signed in; sign-in stamps it too). Online =
  // seen in the last 120 s; otherwise the chat shows the last-seen time,
  // or "Ausente" when never seen. Never faked: no green dot without a
  // recent heartbeat.
  lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }),
  // KYVA WALLET client balance in MXN: credited from deposits net of the
  // 2% deposit fee. Informational ledger balance in test mode.
  walletBalanceMxn: integer("wallet_balance_mxn").notNull().default(0),
  // Referral program: every account owns a shareable code; accounts that
  // registered with someone else's code point back at their referrer.
  // Rewards are real wallet money (see the referrals table), never
  // expiring credits.
  referralCode: text("referral_code").notNull().default(""),
  referredById: integer("referred_by_id"),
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
  // Subcategory taxonomy of the branch, stored as a JSON array of
  // names (e.g. ["Derecho familiar", "Divorcio", …]). Feeds the
  // Explore subcategory filter, the profile specialty suggestions
  // and the publish-request specialty picker. Empty = none defined.
  subcategories: text("subcategories").notNull().default(""),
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
  // Country the professional works from (free text from the shared
  // country list, default México). KYVA is international: profiles
  // and requests from any country are searchable and filterable.
  country: text("country").notNull().default("México"),
  // Physical branch / office (sucursal, despacho, consultorio) the
  // professional can share in KYVA CONNECT: its street address and
  // its Google Maps link. Both empty when they work without a
  // physical office — then they can still share a Maps link or their
  // live position from the chat itself.
  officeAddress: text("office_address").notNull().default(""),
  mapsUrl: text("maps_url").notNull().default(""),
  // KYVA AGENDA availability: the days and hours this professional
  // accepts appointments, as JSON [{day 0-6 (0 = Sunday), open, from,
  // to}]. Empty = no schedule published (appointments are not
  // day-restricted). The professional edits it anytime and bookings
  // validate against the live value.
  weeklyHours: text("weekly_hours").notNull().default(""),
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
  // PayPal Payouts: email de PayPal del proveedor para retiros
  // por Payouts API (en vivo, contra api-m.paypal.com). Solo el
  // email, nunca credenciales.
  paypalEmail: text("paypal_email").notNull().default(""),
  // Onboarding Express completado según el webhook account.updated
  // de Stripe (payouts_enabled en la cuenta conectada).
  stripeOnboardingCompletedAt: integer("stripe_onboarding_completed_at", { mode: "timestamp_ms" }),
  // Typical response time, free text set by the professional (e.g. "1 h").
  // Only shown when the professional actually provided it.
  responseTime: text("response_time").notNull().default(""),
  // Profile banner uploaded by the professional (owned blob; empty =
  // category cover art is used on the public profile instead).
  bannerBlobKey: text("banner_blob_key").notNull().default(""),
  // KYVA VIP: granted only by KYVA ADMIN to service providers.
  isVip: integer("is_vip", { mode: "boolean" }).notNull().default(false),
  // KYVA PRO: curated by KYVA ADMIN on top of the triple verification
  // (cédula + skill test + real performance). VIP is a separate,
  // admin-granted distinction and never implies PRO.
  isPro: integer("is_pro", { mode: "boolean" }).notNull().default(false),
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
  price: integer("price").notNull().default(0), // MXN (tarifa por hora cuando billing_type = hourly)
  // Cobro: precio fijo por entrega, o por hora trabajada con
  // temporizador y registro semanal aprobado por el cliente.
  billingType: text("billing_type", { enum: ["fixed", "hourly"] })
    .notNull()
    .default("fixed"),
  deliveryTime: text("delivery_time").notNull().default(""),
  // Tiered packages (Básico / Estándar / Premium…) and paid extras
  // (entrega rápida, revisiones extra, archivos fuente…), stored as
  // JSON arrays written by the professional: tiers are
  // [{name, price, deliveryTime, features}], extras [{name, price}].
  // Empty string = the service only has its base price.
  tiers: text("tiers").notNull().default(""),
  extras: text("extras").notNull().default(""),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  // Soft-delete (migration 0044): the project leaves the marketplace
  // and the owner's list, but its contracts, conversations and
  // reviews keep working through the row. Null = not deleted.
  deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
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
  // Country the request is published from (default México); the
  // requests board filters by it so demand from anywhere in the
  // world is findable.
  country: text("country").notNull().default("México"),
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
  // PDF extra del profesional (migración 0043): un solo documento
  // (cotización, portafolio, documento de apoyo) que el solicitante
  // descarga desde la tarjeta de la propuesta. Los bytes viven como
  // blob con clave imposible de adivinar; aquí solo van metadatos.
  pdfBlobKey: text("pdf_blob_key").notNull().default(""),
  pdfFileName: text("pdf_file_name").notNull().default(""),
  pdfMimeType: text("pdf_mime_type").notNull().default(""),
  pdfSizeBytes: integer("pdf_size_bytes").notNull().default(0),
  createdAt: ts("created_at"),
});

// Archivos de contexto de una solicitud (migración 0043): hasta 5
// por solicitud — imagen, video o PDF — que complementan la
// descripción para que el profesional cotice con más información.
// `kind` es "image" | "video" | "pdf" (enum a nivel de aplicación).
// Los bytes viven como blob con clave imposible de adivinar.
export const requestAttachments = sqliteTable("request_attachments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  requestId: integer("request_id")
    .notNull()
    .references(() => requests.id),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  kind: text("kind").notNull().default(""),
  fileName: text("file_name").notNull().default(""),
  mimeType: text("mime_type").notNull().default(""),
  sizeBytes: integer("size_bytes").notNull().default(0),
  blobKey: text("blob_key").notNull().default(""),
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
  // encrypted caption), a document (file blob below; payload JSON
  // carries the file name, size and MIME type, and the body holds the
  // E2EE-encrypted file name as the card's label — the bytes themselves
  // are stored exactly like chat images: validated by magic bytes and
  // kept under an unguessable blob key), a service offer card, a charge
  // card (both carry their public catalog/contract data in `payload`
  // JSON — the body still travels E2EE-encrypted as the card's label),
  // a call card (payload JSON carries the call id, kind, outcome and
  // duration; the body is the encrypted call label, like the other
  // cards) or a voice note (audio blob below; the body holds the
  // E2EE-encrypted LIVE transcript the sender's device produced while
  // recording — empty when the browser could not transcribe — and
  // `payload` JSON carries the clip's duration in seconds) or a shared
  // location (payload JSON carries the place label, its address and the
  // Google Maps URL — the provider's sucursal/despacho link or a
  // live position — while the body holds the E2EE-encrypted label).
  kind: text("kind", { enum: ["text", "image", "document", "service", "charge", "call", "voice", "location"] })
    .notNull()
    .default("text"),
  imageBlobKey: text("image_blob_key").notNull().default(""),
  audioBlobKey: text("audio_blob_key").notNull().default(""),
  // Chat document attachment (migration 0041): the unguessable blob
  // key of the uploaded file, same treatment as image_blob_key.
  fileBlobKey: text("file_blob_key").notNull().default(""),
  payload: text("payload").notNull().default(""),
  // Set when the sender edits the message; the new body replaces the
  // old ciphertext and both sides converge on the next poll.
  editedAt: integer("edited_at", { mode: "timestamp_ms" }),
  readAt: integer("read_at", { mode: "timestamp_ms" }),
  // Message deletion (migration 0038): deletedForAllAt stamps a
  // sender's "delete for everyone" — the body, payload and blob keys
  // are cleared with it, so the row survives only as a tombstone for
  // both sides. deletedForUserIds is a JSON array of user ids that
  // hid the message "for me" only; the other side keeps it.
  deletedForAllAt: integer("deleted_for_all_at", { mode: "timestamp_ms" }),
  deletedForUserIds: text("deleted_for_user_ids").notNull().default("[]"),
  createdAt: ts("created_at"),
});

export const conversationStates = sqliteTable("conversation_states", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  conversationId: integer("conversation_id")
    .notNull()
    .references(() => conversations.id),
  // Archive (migration 0038): the chat leaves the inbox for an
  // "Archivados" section; nothing is deleted. A new message clears it.
  archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
  // Delete (migration 0038): the chat leaves the inbox and its
  // history hides for this user only; the other participant keeps
  // everything. A new message reopens it, like an archived chat.
  deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  // True when the delete was downgraded to a hide: the pair had an
  // active contract or pending payments/escrow, so the history must
  // stay reachable from Mis contrataciones and Admin's records.
  deleteProtected: integer("delete_protected", { mode: "boolean" })
    .notNull()
    .default(false),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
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
  // The published service this contract hired, when it came from a
  // direct service hire (hireService). Proposal-based contracts leave
  // it null. Reviews join through this column so every service shows
  // its own live rating and review count.
  serviceId: integer("service_id").references(() => services.id),
  clientId: integer("client_id")
    .notNull()
    .references(() => users.id),
  professionalId: integer("professional_id")
    .notNull()
    .references(() => users.id),
  title: text("title").notNull(),
  scope: text("scope").notNull().default(""),
  // What the client will receive and the agreed delivery date
  // (YYYY-MM-DD, empty when not set). A chat-sent project (sendChatCharge)
  // fills these from its optional fields so the contract is born fully
  // defined; other creation paths leave them empty.
  deliverables: text("deliverables").notNull().default(""),
  deliveryDate: text("delivery_date").notNull().default(""),
  amount: integer("amount").notNull(), // MXN agreed fees (en contratos por hora: total ya pagado por semanas aprobadas)
  // Cobro por hora: la tarifa pactada por hora trabajada. El importe
  // no se fija al inicio: nace de las horas registradas con el
  // temporizador (o captura manual) que el cliente aprueba en el
  // registro semanal (weekly_logs); cada semana aprobada y pagada
  // suma su total a `amount` con el mismo reparto 95/5.
  billingType: text("billing_type", { enum: ["fixed", "hourly"] })
    .notNull()
    .default("fixed"),
  hourlyRateMxn: integer("hourly_rate_mxn").notNull().default(0), // MXN por hora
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
  // KYVA ESCROW (pago protegido por hitos), double track decided at
  // payment time: `immediate` — a professional with a verified track
  // record (cédula comprobada + completed contracts, or a completed
  // contract with this same client) keeps the guaranteed instant 95%
  // settlement; `escrow` — a new relationship: the settlement is born
  // `held` and is released when the client approves the delivery, or
  // automatically 48 h after delivery without a client response.
  paymentMode: text("payment_mode", { enum: ["immediate", "escrow"] })
    .notNull()
    .default("immediate"),
  escrowStatus: text("escrow_status", {
    enum: ["none", "held", "released", "auto_released"],
  })
    .notNull()
    .default("none"),
  // When the professional marked the contract delivered (escrow's 48 h
  // auto-release clock starts here). Null until delivery.
  deliveredAt: integer("delivered_at", { mode: "timestamp_ms" }),
  // One-click contract clauses chosen free at creation: an NDA and the
  // assignment of intellectual property to the client upon payment.
  includeNda: integer("include_nda", { mode: "boolean" })
    .notNull()
    .default(false),
  ipTransfer: integer("ip_transfer", { mode: "boolean" })
    .notNull()
    .default(false),
  // NDA con firma de ambas partes (migración 0042): 1 en TODO contrato
  // creado desde el lanzamiento del NDA; 0 en los preexistentes, que
  // quedan con estado "no aplica" y siguen su flujo normal sin NDA.
  ndaRequired: integer("nda_required", { mode: "boolean" })
    .notNull()
    .default(false),
  // Set when this contract is one monthly charge of a recurring plan.
  recurringPlanId: integer("recurring_plan_id"),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- NDA signatures (migración 0042) ----------
// Una fila por firma del acuerdo de confidencialidad de un contrato:
// el nombre legal que escribió la parte, cuándo firmó (hora del
// servidor) y la versión del acuerdo que aceptó. El rol (client /
// professional) lo deriva el servidor del contrato, nunca el cliente,
// y los índices únicos impiden firmar dos veces la misma parte.
export const ndaSignatures = sqliteTable("nda_signatures", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  contractId: integer("contract_id")
    .notNull()
    .references(() => contracts.id),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  role: text("role", { enum: ["client", "professional"] })
    .notNull()
    .default("client"),
  legalName: text("legal_name").notNull().default(""),
  agreementVersion: text("agreement_version").notNull().default(""),
  signedAt: ts("signed_at"),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

export const payments = sqliteTable("payments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  counterpartyId: integer("counterparty_id").references(() => users.id),
  kind: text("kind", { enum: ["service", "subscription", "contest"] }).notNull(),
  contractId: integer("contract_id").references(() => contracts.id),
  // Concurso premiado por este pago (kind "contest"); NULL en el resto.
  // Entero simple, sin referencia FK: contests.payment_id ya apunta a
  // payments y la referencia inversa crearía una circularidad que
  // Drizzle no puede inferir (mismo patrón que payouts.withdrawal_id).
  contestId: integer("contest_id"),
  plan: text("plan").notNull().default(""),
  amount: integer("amount").notNull(), // MXN
  // Payment channel: KYVA PAY card/SPEI (Stripe Connect rail) or the
  // Mercado Pago rail — `mercadopago` (card or MP account balance,
  // confirmed at once) and `oxxo` (cash at OXXO with a payment slip,
  // confirmed when the cash lands).
  method: text("method", { enum: ["card", "spei", "mercadopago", "oxxo"] })
    .notNull()
    .default("card"),
  // KYVA PAY cobra en vivo con Stripe Connect (en pruebas, solo
  // con KYVA_PAY_MODE=test explícito, el estado es el mismo valor
  // histórico "confirmed_test": el nombre es legado y solo indica
  // "confirmado"; en vivo solo se escribe tras un cobro real
  // verificado en Stripe o una aprobación de Admin con comprobante.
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
  // Referral discount applied to this charge (MXN): the invited client
  // pays amount − discount on their first hire; KYVA funds the
  // difference out of its own side, so the professional's 95% net and
  // the agreed price never shrink. 0 on every non-referral payment.
  referralDiscountMxn: integer("referral_discount_mxn").notNull().default(0),
  // IVA (16%, migración 0046): `amount` is ALWAYS the total the payer
  // paid. For a service contract the agreed price is the BASE and the
  // IVA is added on top (total = base × 1.16); for a membership the
  // shown price is the FINAL price with IVA included (base =
  // total / 1.16). base + iva = amount, always. REAL (not integer)
  // because the split of a final price can carry centavos
  // ($75 → base $64.66 + IVA $10.34). Old rows (pre-0046) keep 0/0
  // and readers fall back to `amount` as the base.
  baseMxn: real("base_mxn").notNull().default(0),
  ivaMxn: real("iva_mxn").notNull().default(0),
  // Stripe: el PaymentIntent (pi_...) que cobró este pago.
  // Vacío en SPEI/OXXO y en pagos simulados de pruebas sin llave.
  stripePaymentIntentId: text("stripe_payment_intent_id").notNull().default(""),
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
  // IVA (16%, migración 0046): the settlement itself is always on the
  // BASE (grossMxn = base, net = 95% of base). ivaMxn is the tax
  // charged on top of that base, held in KYVA ESCROW with the total
  // and recorded here so the tax ledger never has to re-derive it.
  // baseMxn mirrors grossMxn for readers that only look at payouts.
  baseMxn: real("base_mxn").notNull().default(0),
  ivaMxn: real("iva_mxn").notNull().default(0),
  // `held` is the KYVA ESCROW state: the obligation exists and is
  // folio-bearing from payment, but it only becomes `guaranteed`
  // (payable) when the client approves the delivery or the 48 h
  // auto-release fires. `reversed` remains refund-only.
  status: text("status", { enum: ["guaranteed", "held", "reversed"] })
    .notNull()
    .default("guaranteed"),
  reference: text("reference").notNull(), // settlement folio (KYVA-LIQ-…)
  // Stripe (fase 3): la transferencia de Stripe Connect (tr_...) que
  // liquidó esta liquidación. La rellena el webhook payout.paid o la
  // aprobación del retiro; vacía mientras sea solo obligación ledger.
  stripeTransferId: text("stripe_transfer_id").notNull().default(""),
  // Reclamo a la wallet (fase 3, migración 0050): cuándo esta
  // liquidación garantizada pasó al saldo de la wallet del proveedor
  // (NULL = aún en el ledger). Solo se reclama una vez.
  claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  // Retiro que terminó sacando este dinero de la wallet (auditoría).
  withdrawalId: integer("withdrawal_id"),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- Security: auth event log for rate limiting / anti-bot ----------

export const securityEvents = sqliteTable("security_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull(),
  kind: text("kind", {
    enum: ["login_fail", "login_ok", "register", "honeypot", "banned_register"],
  }).notNull(),
  createdAt: ts("created_at"),
});

export const subscriptions = sqliteTable("subscriptions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  plan: text("plan", { enum: ["client", "professional", "company"] }).notNull(),
  status: text("status", { enum: ["active", "cancelled", "past_due"] })
    .notNull()
    .default("active"),
  priceMxn: integer("price_mxn").notNull().default(50),
  // IVA (16%, migración 0046): priceMxn is the FINAL monthly price
  // with IVA included ($75 / $120). baseMxn + ivaMxn = priceMxn; only
  // the base goes to KYVA as revenue, the IVA is tax for the SAT.
  // Existing rows (e.g. a $50 test membership) keep 0/0 and are NOT
  // repriced: new prices apply to new purchases only.
  baseMxn: real("base_mxn").notNull().default(0),
  ivaMxn: real("iva_mxn").notNull().default(0),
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
  // Photos the client attached to the review (owned blob keys, JSON
  // array, max 3): visual evidence of the delivered work — good or
  // bad — shown publicly with the review so future clients see what
  // they are buying. Empty string = no photos.
  imageKeys: text("image_keys").notNull().default(""),
  createdAt: ts("created_at"),
});

export const notifications = sqliteTable("notifications", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  kind: text("kind").notNull(),
  text: text("text").notNull(),
  // Compact route token the notification links to ("story:12",
  // "professional:5", "chat:3", "explore:"). Empty = no destination.
  link: text("link").notNull().default(""),
  read: integer("read", { mode: "boolean" }).notNull().default(false),
  createdAt: ts("created_at"),
});

// ---------- Web Push subscriptions (PWA) ----------
// One row per browser/device a user enabled push on. The endpoint is
// the push service URL issued by the browser (FCM / Mozilla / Apple);
// p256dh + auth are the subscription's public encryption keys — the
// private half never leaves the device. Every row of `notifications`
// also fans out to these subscriptions (see sendPushToUser in
// actions.ts), so messages, proposals, payments and contracts reach
// the phone even while KYVA is closed. Dead endpoints (404/410 from
// the push service) are deleted on the next send attempt.
export const pushSubscriptions = sqliteTable("push_subscriptions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  userAgent: text("user_agent").notNull().default(""),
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
  // IVA (16%, migración 0046) on the deposit fee: feeIvaMxn is 16% of
  // feeMxn and totalFeeMxn = feeMxn + feeIvaMxn is what is actually
  // discounted (netMxn = grossMxn − totalFeeMxn). REAL because the
  // split can carry centavos ($1,000 → fee $20 + IVA $3.20 = $23.20
  // discounted, $976.80 credited).
  feeIvaMxn: real("fee_iva_mxn").notNull().default(0),
  totalFeeMxn: real("total_fee_mxn").notNull().default(0),
  method: text("method", { enum: ["card", "spei", "mercadopago", "oxxo"] })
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
  // The PAID contract (asesoría/contratación) this appointment belongs
  // to. KYVA AGENDA only unlocks with a confirmed payment between the
  // pair: createBooking resolves and stores the contract here, so the
  // agenda is always traceable to the asesoría that was paid for.
  contractId: integer("contract_id").references(() => contracts.id),
  // When the 24 h reminder was delivered to both parties (in-app +
  // Web Push via notify). Null until sent; stamped once, so nobody
  // is reminded twice about the same appointment.
  reminderSentAt: integer("reminder_sent_at", { mode: "timestamp_ms" }),
  // Cancellation ledger (owner rule): cancelling an appointment
  // costs the canceller $100 MXN — $80 go to the other party and
  // $20 to KYVA — settled through KYVA WALLET at cancel time and
  // recorded here so the split is always auditable.
  cancelledBy: integer("cancelled_by"),
  cancelFeeMxn: integer("cancel_fee_mxn").notNull().default(0),
  cancelFeeOtherMxn: integer("cancel_fee_other_mxn").notNull().default(0),
  cancelFeePlatformMxn: integer("cancel_fee_platform_mxn").notNull().default(0),
  // Held share of the cancellation fee: when the counterparty was
  // suspended at cancel time, the $80 that would have been credited
  // to them is NOT credited — it is held here and released to them
  // on reactivation (or refunded to the canceller if the account is
  // deleted after a rejected/expired appeal).
  cancelFeeOtherHeld: integer("cancel_fee_other_held").notNull().default(0),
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
  // The contract status the dispute interrupted. KYVA RESOLVE's
  // resolution restores it verbatim, so a resolved case never leaves
  // the contract stranded in `disputed` (the same pattern refunds use
  // with contracts.refund_from_status). Empty on legacy rows.
  contractStatusBefore: text("contract_status_before").notNull().default(""),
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
  // IVA (16%, migración 0046) for sponsorships: amountMxn is the BASE
  // and the IVA is added on top (totalMxn = base × 1.16). Donations
  // are voluntary, not a sale, so they carry NO IVA (ivaMxn = 0 and
  // totalMxn = amountMxn).
  ivaMxn: real("iva_mxn").notNull().default(0),
  totalMxn: real("total_mxn").notNull().default(0),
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
// Deployment configuration the owner controls from KYVA ADMIN — the
// Google OAuth client (id + secret) that turns Google sign-in on, and
// the Resend API key (+ sender address) that turns automatic
// recovery-code email on. Secrets are write-only through the API: no
// action ever returns them.

export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull().default(""),
  updatedAt: ts("updated_at"),
});

// ---------- Password recovery ("¿Se te olvidó la contraseña?") ----------
// One row per reset request. The flow is email-first: the user
// registers a request and, when transactional email is configured
// (Resend — API key from the deployment environment or saved by the
// owner in KYVA ADMIN), the server generates a personal 6-digit code
// and emails it to the account's registered address in the same step
// (status `code_issued`); the user verifies the code first and only
// then sets a new password that must pass the same policy as
// registration. Only the code's SHA-256 hash is stored here, with a
// 30-minute expiry. `attempts` counts failed verifications/redemptions;
// at 5 the request is cancelled. When email is not configured or a
// send fails, the row stays `pending` in the KYVA ADMIN queue, whose
// manual code issue remains the backup. Admin accounts never appear
// here: the administrator's only door is the /admin activation flow.

export const passwordResets = sqliteTable("password_resets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  // SHA-256 hex of the 6-digit code; empty until KYVA ADMIN issues one.
  codeHash: text("code_hash").notNull().default(""),
  // When the issued code stops working (issue time + 30 minutes).
  codeExpiresAt: integer("code_expires_at", { mode: "timestamp_ms" }),
  attempts: integer("attempts").notNull().default(0),
  status: text("status", {
    enum: ["pending", "code_issued", "completed", "cancelled"],
  })
    .notNull()
    .default("pending"),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- Skill tests (pruebas de habilidad) + triple verification ----------
// One graded attempt per row. The questions live server-side; the
// client only ever receives the questions WITHOUT the correct answers,
// and grading happens in the submit action. A professional's visible
// level derives from three independent proofs: cédula profesional
// comprobada (verifications + profiles.credentials_reviewed), a passed
// skill test in their category (this table) and real performance
// (completed contracts + ratings from the contracts/reviews tables).
// KYVA PRO adds profiles.is_pro, curated by KYVA ADMIN.

export const skillTests = sqliteTable("skill_tests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  category: text("category").notNull(),
  score: integer("score").notNull().default(0), // 0–100
  passed: integer("passed", { mode: "boolean" }).notNull().default(false),
  createdAt: ts("created_at"),
});

// ---------- Referral program (dinero real en wallet) ----------
// One row per invited account. When the invited user COMPLETES their
// first hire, both sides are credited real money in their KYVA WALLET
// balance (users.wallet_balance_mxn) — not expiring credits — and the
// invited user also gets a one-time discount on that first hire,
// funded by KYVA (see payments.referral_discount_mxn).

export const referrals = sqliteTable("referrals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  referrerId: integer("referrer_id")
    .notNull()
    .references(() => users.id),
  referredId: integer("referred_id")
    .notNull()
    .unique()
    .references(() => users.id),
  status: text("status", { enum: ["invited", "rewarded"] })
    .notNull()
    .default("invited"),
  // The invited user's one-time first-hire discount: true once spent.
  discountUsed: integer("discount_used", { mode: "boolean" })
    .notNull()
    .default(false),
  rewardMxn: integer("reward_mxn").notNull().default(0), // credited to EACH side
  rewardedAt: integer("rewarded_at", { mode: "timestamp_ms" }),
  createdAt: ts("created_at"),
});

// ---------- Saved searches & demand alerts ----------
// A professional saves demand searches (kind=demand: open requests in
// their specialty/city) and a client saves supply searches
// (kind=supply: new professionals). Matches are computed from real
// rows; matching events also raise notifications.

export const savedSearches = sqliteTable("saved_searches", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  kind: text("kind", { enum: ["demand", "supply"] }).notNull(),
  query: text("query").notNull().default(""),
  category: text("category").notNull().default(""),
  location: text("location").notNull().default(""),
  createdAt: ts("created_at"),
});

// ---------- Super admin (/ddadmin): admin-account change history ----------
// Every activation, deactivation and deletion of an ADMIN account by
// the super admin is recorded here with text snapshots of both sides,
// so the history survives even the deletion it may describe. Only the
// super admin (CEO) can write or read this log.

export const adminAccountEvents = sqliteTable("admin_account_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  actorId: integer("actor_id").notNull(),
  actorName: text("actor_name").notNull().default(""),
  // No FK on the target: a deleted admin's history must remain readable.
  targetId: integer("target_id").notNull(),
  targetName: text("target_name").notNull().default(""),
  targetEmail: text("target_email").notNull().default(""),
  targetUsername: text("target_username").notNull().default(""),
  // "password_reset" (CEO-only admin password reset, 2026-12-09) joins
  // the list with no migration: in SQLite this column is plain TEXT
  // (see 0018), the enum is TypeScript-only.
  action: text("action", { enum: ["activated", "deactivated", "deleted", "password_reset"] }).notNull(),
  createdAt: ts("created_at"),
});

// ---------- KYVA STORIES: success cases (casos de éxito) ----------
// A professional publishes a real result from a contract they delivered:
// a vertical video (TikTok-style feed), an image, a PDF document or a
// text-only case. Every upload passes an AUTOMATIC moderation gate
// before it can appear: file signature/size checks, a deterministic
// illegal-content blocklist over the text, and AI classification of the
// text (plus vision classification of images and of a video's poster
// frame). `blocked` content is never stored as public; `flagged`
// content is stored but hidden from the feed until KYVA ADMIN reviews
// it; only `passed` content is published. Seeded demonstration cases
// carry isExample=1 and are labeled "Ejemplo" everywhere they render —
// they illustrate the format and are never presented as real client
// results.

export const successStories = sqliteTable("success_stories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  profileId: integer("profile_id").references(() => profiles.id),
  // The contract this case comes from, when the provider links one of
  // their own contracts (ownership is enforced server-side).
  contractId: integer("contract_id"),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  category: text("category").notNull().default(""),
  // How the client is credited in public: a display label the provider
  // chooses (e.g. "Restaurante en CDMX") — never a private identifier.
  clientLabel: text("client_label").notNull().default(""),
  // The concrete outcome, in the provider's own words ("+40% de
  // reservaciones en 2 meses"). Empty when they state none.
  resultText: text("result_text").notNull().default(""),
  mediaType: text("media_type", { enum: ["video", "image", "pdf", "text"] })
    .notNull()
    .default("text"),
  mediaBlobKey: text("media_blob_key").notNull().default(""),
  mediaMime: text("media_mime").notNull().default(""),
  // Optional PDF document ATTACHED to the case, independent of the
  // main media: a video (or image/text) case can carry its supporting
  // document, and the case's mini landing embeds it whenever it
  // exists. Empty for document-type cases — there the media IS the PDF.
  docBlobKey: text("doc_blob_key").notNull().default(""),
  // Poster/cover image for videos and PDFs (owned blob).
  thumbBlobKey: text("thumb_blob_key").notNull().default(""),
  status: text("status", { enum: ["published", "flagged", "rejected"] })
    .notNull()
    .default("published"),
  moderationStatus: text("moderation_status", {
    enum: ["passed", "flagged", "blocked"],
  })
    .notNull()
    .default("passed"),
  moderationReason: text("moderation_reason").notNull().default(""),
  isExample: integer("is_example", { mode: "boolean" })
    .notNull()
    .default(false),
  viewsCount: integer("views_count").notNull().default(0),
  // Client tagged in this case: the client of one of the author's
  // completed contracts (enforced server-side on publish). The tagged
  // client is notified with a direct link to the case, and the case
  // shows who was tagged. Null = no client tagged.
  taggedClientId: integer("tagged_client_id").references(() => users.id),
  createdAt: ts("created_at"),
});

// ---------- Smart recommendations ("Te puede interesar") ----------
// One live row per (client, professional) pair, born when a contract of
// the client completes: other active professionals in the same category
// as that contract. The client dismisses them; a dismissed pair is never
// re-created for the same contract, and a new completion can surface a
// new professional. Never invented: every row traces to a real completed
// contract (contractId) and a real active profile.
export const recommendations = sqliteTable("recommendations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  professionalId: integer("professional_id")
    .notNull()
    .references(() => users.id),
  category: text("category").notNull().default(""),
  contractId: integer("contract_id").references(() => contracts.id),
  status: text("status", { enum: ["new", "dismissed"] })
    .notNull()
    .default("new"),
  createdAt: ts("created_at"),
});

// ---------- Refund requests (super-admin decision only) ----------
// One row per refund request, born PENDING and never auto-resolved:
// the client requests it (or a dispute resolution routes one), Dilan
// gets an email with the full case, and ONLY the super admin decides
// (approve = 100% back to the client, both sides reversed; reject =
// the contract resumes exactly). The decision, its note and its author
// live here and in the audit log; the client and the professional see
// the real status, never a promise before the decision.
export const refundRequests = sqliteTable("refund_requests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  contractId: integer("contract_id")
    .notNull()
    .references(() => contracts.id),
  requestedBy: integer("requested_by")
    .notNull()
    .references(() => users.id),
  reason: text("reason").notNull().default(""),
  evidence: text("evidence").notNull().default(""),
  status: text("status", { enum: ["pending", "approved", "rejected"] })
    .notNull()
    .default("pending"),
  decisionNote: text("decision_note").notNull().default(""),
  decidedBy: integer("decided_by").references(() => users.id),
  decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- Saved items (likes & guardados) ----------
// What a user saved to revisit later: a success story ("story") or a
// service ("service"). Profiles keep the existing favorites table;
// story likes keep living in success_story_likes. One row per
// (user, kind, target) — saving twice is a no-op, unsaving deletes.
export const savedItems = sqliteTable("saved_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  kind: text("kind", { enum: ["story", "service"] }).notNull(),
  targetId: integer("target_id").notNull(),
  createdAt: ts("created_at"),
});

export const successStoryLikes = sqliteTable("success_story_likes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storyId: integer("story_id")
    .notNull()
    .references(() => successStories.id),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  createdAt: ts("created_at"),
});

// ---------- Recurring plans (contratos recurrentes) ----------
// A monthly plan with one professional (e.g. 4 sessions a month,
// monthly maintenance). Creation charges the first month immediately
// through the same KYVA PAY settlement flow as any contract; each due
// charge creates its own contract + payment + settlement, and
// cancelling is one step that stops every future charge (the current
// paid month is never clawed back).

// ---------- CONTACT US: the platform's single contact inbox ----------
// The owner dedicated ONE mailbox to the public "Contáctanos" form
// (kyvaagency@gmail.com, created by him for exactly this purpose and
// used for nothing else — password recovery keeps its own flow and
// KYVA CONNECT stays in-app). Every submission is stored FIRST in
// contact_messages and only then emailed to that mailbox through
// Resend, so a message is never lost when email is unconfigured or a
// send fails: KYVA ADMIN reads the same rows, sees each delivery
// status, and can re-send the pending ones. The destination lives in
// app_settings ("contact_email") so KYVA ADMIN can change it; the
// code default is the owner's dedicated address.

export const contactMessages = sqliteTable("contact_messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  email: text("email").notNull(),
  subject: text("subject", {
    enum: ["general", "soporte", "ventas", "prensa", "otro"],
  })
    .notNull()
    .default("general"),
  message: text("message").notNull(),
  // Delivery to the contact mailbox: `sent` = Resend accepted it,
  // `queued` = stored safely, email not configured yet (KYVA ADMIN
  // can re-send), `failed` = Resend was configured but rejected the
  // send (e.g. the free-plan sender may only write to the Resend
  // account's own address until a domain is verified).
  deliveryStatus: text("delivery_status", {
    enum: ["sent", "queued", "failed"],
  })
    .notNull()
    .default("queued"),
  createdAt: ts("created_at"),
});

// ---------- CONTACT US: server-issued anti-spam challenges (CAPTCHA) ----------
// The contact form is public and account-less, so before a message is
// accepted the server issues a one-time arithmetic challenge: only
// SHA-256 hashes of the token and of the answer are stored, the token
// expires in 10 minutes, and a challenge is consumed by its FIRST
// submission attempt (right or wrong), so answers cannot be brute-
// forced by replay. Combined with the form's honeypot field, its
// timing trap and per-email/global rate limits (abuse_events), this
// is the form's anti-spam wall — no third-party CAPTCHA keys exist in
// the deployment, so the challenge is KYVA's own.

export const contactChallenges = sqliteTable("contact_challenges", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  tokenHash: text("token_hash").notNull(),
  answerHash: text("answer_hash").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  usedAt: integer("used_at", { mode: "timestamp_ms" }),
  createdAt: ts("created_at"),
});

// ---------- Mercado Pago payments (card / MP account / OXXO cash) ----------
// A Mercado Pago charge intent for any of the three things KYVA sells:
// a contract, a membership or a KYVA WALLET deposit. Card and MP-account
// payments confirm immediately; an OXXO payment is born `pending` with
// its payment slip (ticket number + barcode digits) and a clear expiry
// (72 h) and only applies its effects — contract settlement, membership
// activation, wallet credit — when the cash payment is confirmed (in
// production: Mercado Pago's webhook; in the labeled test mode: the
// payer's "ya pagué" simulation in the app). A pending slip whose
// expiry passes is marked `expired` lazily on read and can never be
// confirmed afterwards. Mercado Pago credentials live write-only in
// app_settings (KYVA ADMIN); KYVA never invents them, and real charging
// stays off until the owner connects his account and activates it.

export const mpPayments = sqliteTable("mp_payments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  purpose: text("purpose", { enum: ["contract", "subscription", "wallet_deposit"] }).notNull(),
  contractId: integer("contract_id").references(() => contracts.id),
  plan: text("plan").notNull().default(""), // "client" | "professional" for subscriptions
  amountMxn: integer("amount_mxn").notNull(), // MXN charged through Mercado Pago
  mpMethod: text("mp_method", { enum: ["card", "account", "oxxo"] }).notNull(),
  status: text("status", { enum: ["pending", "en_verificacion", "confirmed_test", "expired", "cancelled"] })
    .notNull()
    .default("pending"),
  reference: text("reference").notNull(), // KYVA-MP-… operation reference
  // OXXO slip: the numeric payment reference printed on the slip and
  // encoded in its barcode. Empty for card / MP-account payments.
  oxxoTicket: text("oxxo_ticket").notNull().default(""),
  // When an OXXO slip stops being payable (creation + 72 h).
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
  confirmedAt: integer("confirmed_at", { mode: "timestamp_ms" }),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- Antifraud: legal identity verification (KYC) ----------
// One row per account: the legal identity KYVA holds so that a payment
// made outside the card rails (SPEI, OXXO cash, Mercado Pago) can be
// tied to a real, identifiable person. The user uploads an official
// document (credencial de elector INE, passport, driver's license) —
// front and back as owned blobs — plus the legal name, document
// number, CURP and address exactly as printed. KYVA ADMIN reviews it
// by hand; only a `verificada` identity may pay through SPEI, OXXO or
// Mercado Pago. The data is kept as the platform's legal evidence in
// case of fraud or a charge dispute (anti-fraud / anti-money-
// laundering record), and is never shown publicly or sold.

export const identityVerifications = sqliteTable("identity_verifications", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .unique()
    .references(() => users.id),
  docType: text("doc_type", { enum: ["ine", "pasaporte", "licencia", "otro"] })
    .notNull()
    .default("ine"),
  legalName: text("legal_name").notNull().default(""), // full name as printed on the document
  docNumber: text("doc_number").notNull().default(""), // clave de elector / document number
  curp: text("curp").notNull().default(""),
  address: text("address").notNull().default(""),
  frontBlobKey: text("front_blob_key").notNull().default(""),
  backBlobKey: text("back_blob_key").notNull().default(""),
  status: text("status", { enum: ["pendiente", "verificada", "rechazada"] })
    .notNull()
    .default("pendiente"),
  reviewNote: text("review_note").notNull().default(""),
  reviewedBy: integer("reviewed_by"),
  reviewedAt: integer("reviewed_at", { mode: "timestamp_ms" }),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- Antifraud: manual payment verification (SPEI / OXXO) ----------
// A payment KYVA cannot see arrive on its own (a SPEI transfer the
// client made from their bank, or cash handed over at an OXXO counter)
// is NEVER settled on the payer's word alone: the payer uploads the
// receipt (comprobante) and the name on the sending account, and the
// payment's real effects — contract settlement, wallet credit,
// membership activation — only run when KYVA ADMIN marks the row
// `verificado` after matching amount, reference and receipt against
// the verified identity on file. Rejection keeps the full audit trail
// (who, when, why) so a fraud attempt is itself documented evidence.

export const paymentVerifications = sqliteTable("payment_verifications", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  channel: text("channel", { enum: ["spei", "oxxo", "mercadopago"] }).notNull(),
  kind: text("kind", { enum: ["contract", "wallet_deposit", "subscription"] }).notNull(),
  contractId: integer("contract_id").references(() => contracts.id),
  weeklyLogId: integer("weekly_log_id").references(() => weeklyLogs.id),
  mpPaymentId: integer("mp_payment_id").references(() => mpPayments.id),
  plan: text("plan").notNull().default(""), // "client" | "professional" for subscriptions
  amountMxn: integer("amount_mxn").notNull(),
  reference: text("reference").notNull(), // the KYVA operation reference the payer must quote
  payerName: text("payer_name").notNull().default(""), // name on the sending bank account / receipt
  transferKey: text("transfer_key").notNull().default(""), // SPEI clave de rastreo / OXXO receipt folio
  proofBlobKey: text("proof_blob_key").notNull().default(""), // receipt image (owned blob)
  status: text("status", { enum: ["pendiente", "verificado", "rechazado"] })
    .notNull()
    .default("pendiente"),
  reviewNote: text("review_note").notNull().default(""),
  reviewedBy: integer("reviewed_by"),
  reviewedAt: integer("reviewed_at", { mode: "timestamp_ms" }),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- Fiscal profiles (datos fiscales) ----------
// One row per account: the fiscal identity the user RECEIVES invoices
// with (as client: RFC, razón social, régimen, CP, default uso CFDI)
// and ISSUES invoices with (as professional/company: the same fields
// act as emisor data). The CSD certificate files (.cer/.key) the
// emisor needs to stamp CFDIs are stored as owned blobs; the .key
// password is write-only (stored, never returned by any action).
// KYVA never invents fiscal data: every field here was typed by the
// account owner, and invoicing stays in test mode until the owner
// connects a PAC (proveedor autorizado de certificación).

export const fiscalProfiles = sqliteTable("fiscal_profiles", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .unique()
    .references(() => users.id),
  rfc: text("rfc").notNull().default(""),
  razonSocial: text("razon_social").notNull().default(""),
  // SAT c_RegimenFiscal code (e.g. "612", "626", "601").
  regimenFiscal: text("regimen_fiscal").notNull().default(""),
  codigoPostal: text("codigo_postal").notNull().default(""),
  // SAT c_UsoCFDI default for invoices this user receives (e.g. "G03").
  usoCfdiDefault: text("uso_cfdi_default").notNull().default(""),
  // CSD (certificado de sello digital) files for issuing: owned blobs.
  csdCerBlobKey: text("csd_cer_blob_key").notNull().default(""),
  csdCerName: text("csd_cer_name").notNull().default(""),
  csdKeyBlobKey: text("csd_key_blob_key").notNull().default(""),
  csdKeyName: text("csd_key_name").notNull().default(""),
  // Write-only: never selected into any action response.
  csdKeyPassword: text("csd_key_password").notNull().default(""),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- CFDI invoices (facturación) ----------
// One invoice per paid + completed contract. The client requests it
// with THEIR receptor fiscal data (snapshotted on the row, so later
// profile edits never rewrite history); the professional/company
// issues it with THEIR emisor data (also snapshotted at issue time).
// Every invoice carries the money breakdown the client paid: total,
// KYVA's 5% commission and the professional's 95% net — the same split
// recorded on the payment row. In test mode an issued invoice carries
// a KYVA test folio; the real SAT UUID (folio fiscal) is assigned by
// the PAC when the owner connects it, and the row says so honestly.

export const invoices = sqliteTable("invoices", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  contractId: integer("contract_id")
    .notNull()
    .unique()
    .references(() => contracts.id),
  paymentId: integer("payment_id").references(() => payments.id),
  clientId: integer("client_id")
    .notNull()
    .references(() => users.id),
  professionalId: integer("professional_id")
    .notNull()
    .references(() => users.id),
  status: text("status", { enum: ["requested", "issued", "cancelled"] })
    .notNull()
    .default("requested"),
  // Receptor (the client who asked for the invoice) — snapshot.
  receptorRfc: text("receptor_rfc").notNull().default(""),
  receptorRazonSocial: text("receptor_razon_social").notNull().default(""),
  receptorRegimen: text("receptor_regimen").notNull().default(""),
  receptorCp: text("receptor_cp").notNull().default(""),
  usoCfdi: text("uso_cfdi").notNull().default(""),
  // Emisor (the professional/company) — snapshot taken at issue time;
  // empty while the invoice is only requested.
  emisorRfc: text("emisor_rfc").notNull().default(""),
  emisorRazonSocial: text("emisor_razon_social").notNull().default(""),
  emisorRegimen: text("emisor_regimen").notNull().default(""),
  // Money breakdown, copied from the confirmed payment at request time.
  totalMxn: integer("total_mxn").notNull().default(0),
  commissionMxn: integer("commission_mxn").notNull().default(0),
  proNetMxn: integer("pro_net_mxn").notNull().default(0),
  // IVA (16%, migración 0046) of the same payment: baseMxn + ivaMxn
  // = totalMxn. The CFDI desglose shows base / IVA / total so the
  // client's accountant never has to re-derive the tax.
  baseMxn: real("base_mxn").notNull().default(0),
  ivaMxn: real("iva_mxn").notNull().default(0),
  // Test folio (KYVA-CFDI-…) in test mode; the SAT UUID replaces it
  // when a PAC stamps the real CFDI.
  folio: text("folio").notNull().default(""),
  cancelReason: text("cancel_reason").notNull().default(""),
  requestedAt: ts("requested_at"),
  issuedAt: integer("issued_at", { mode: "timestamp_ms" }),
  cancelledAt: integer("cancelled_at", { mode: "timestamp_ms" }),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

export const recurringPlans = sqliteTable("recurring_plans", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientId: integer("client_id")
    .notNull()
    .references(() => users.id),
  professionalId: integer("professional_id")
    .notNull()
    .references(() => users.id),
  title: text("title").notNull(),
  detail: text("detail").notNull().default(""), // e.g. "4 sesiones al mes"
  amountMxn: integer("amount_mxn").notNull(),
  method: text("method", { enum: ["card", "spei"] })
    .notNull()
    .default("card"),
  status: text("status", { enum: ["active", "cancelled"] })
    .notNull()
    .default("active"),
  nextChargeAt: integer("next_charge_at", { mode: "timestamp_ms" }).notNull(),
  lastChargeAt: integer("last_charge_at", { mode: "timestamp_ms" }),
  chargesCount: integer("charges_count").notNull().default(0),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---- KYVA CONNECT calls (voice / video, WebRTC peer-to-peer) ----
// A call belongs to one conversation and, when that conversation was
// born from a contract (or the pair shares one), to that contract too:
// its post-call summary lands there as a conference. Media travels
// directly between the two browsers (WebRTC); the server only relays
// the signaling envelopes below and keeps the call's record.
export const calls = sqliteTable("calls", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  conversationId: integer("conversation_id")
    .notNull()
    .references(() => conversations.id),
  contractId: integer("contract_id").references(() => contracts.id),
  callerId: integer("caller_id")
    .notNull()
    .references(() => users.id),
  calleeId: integer("callee_id")
    .notNull()
    .references(() => users.id),
  kind: text("kind", { enum: ["audio", "video"] }).notNull().default("video"),
  status: text("status", {
    enum: ["ringing", "active", "ended", "missed", "rejected", "cancelled", "failed"],
  })
    .notNull()
    .default("ringing"),
  // The chat message (kind "call") that renders this call's card in
  // the thread; its payload JSON is updated as the call progresses.
  messageId: integer("message_id"),
  startedAt: integer("started_at", { mode: "timestamp_ms" }),
  endedAt: integer("ended_at", { mode: "timestamp_ms" }),
  durationSec: integer("duration_sec").notNull().default(0),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// WebRTC signaling envelopes (SDP offer/answer, ICE candidates, bye).
// The server stores and forwards them verbatim between the two
// participants; it never sees media. Clients poll with a cursor.
export const callSignals = sqliteTable("call_signals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  callId: integer("call_id")
    .notNull()
    .references(() => calls.id),
  senderId: integer("sender_id")
    .notNull()
    .references(() => users.id),
  type: text("type").notNull(), // offer | answer | ice | bye
  payload: text("payload").notNull().default(""),
  createdAt: ts("created_at"),
});

// ---- Conferencias: the post-call record on the contract ----
// When a call ends, KYVA turns what this device heard (live on-device
// transcription) or the participant's own notes into a structured
// summary — what was discussed, agreements, decisions, next steps —
// and files it here, linked to the contract, so the agreement's
// history keeps every conference. One conference per call.
export const conferences = sqliteTable("conferences", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  callId: integer("call_id")
    .notNull()
    .references(() => calls.id),
  contractId: integer("contract_id").references(() => contracts.id),
  conversationId: integer("conversation_id")
    .notNull()
    .references(() => conversations.id),
  createdById: integer("created_by_id")
    .notNull()
    .references(() => users.id),
  otherId: integer("other_id")
    .notNull()
    .references(() => users.id),
  kind: text("kind", { enum: ["audio", "video"] }).notNull().default("video"),
  durationSec: integer("duration_sec").notNull().default(0),
  // The words the summary was built from: the live transcription the
  // creator explicitly opted into during the call (their browser's
  // speech service converts their microphone audio to text), or their
  // typed notes when they did not opt in or the browser could not
  // transcribe. Kept so both parties can audit the summary.
  sourceText: text("source_text").notNull().default(""),
  sourceKind: text("source_kind", { enum: ["transcript", "notes"] })
    .notNull()
    .default("transcript"),
  summary: text("summary").notNull().default(""),
  // JSON string arrays, rendered as lists in the contract.
  agreements: text("agreements").notNull().default("[]"),
  decisions: text("decisions").notNull().default("[]"),
  nextSteps: text("next_steps").notNull().default("[]"),
  topics: text("topics").notNull().default("[]"),
  createdAt: ts("created_at"),
});

// ---------- Contratos por hora: seguimiento de tiempo ----------
// Cada sesión de trabajo de un contrato por hora. El temporizador
// crea la fila al iniciar (ended_at NULL = corriendo) y la cierra al
// detener; la captura manual nace cerrada con la duración declarada.
// Cuando el profesional envía el registro semanal, las filas de esa
// semana quedan ligadas a su weekly_log y bloqueadas; si el cliente
// pide cambios, se desligan y vuelven a ser editables.

export const timeEntries = sqliteTable("time_entries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  contractId: integer("contract_id")
    .notNull()
    .references(() => contracts.id),
  professionalId: integer("professional_id")
    .notNull()
    .references(() => users.id),
  startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
  endedAt: integer("ended_at", { mode: "timestamp_ms" }),
  durationSec: integer("duration_sec").notNull().default(0),
  note: text("note").notNull().default(""),
  source: text("source", { enum: ["timer", "manual"] })
    .notNull()
    .default("timer"),
  weeklyLogId: integer("weekly_log_id").references(() => weeklyLogs.id),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- Contratos por hora: registro semanal ----------
// El profesional agrupa las horas de una semana (lunes a domingo) y
// las envía al cliente. El cliente aprueba o pide cambios; solo una
// semana APROBADA se puede pagar, y al pagarla se registra el pago
// con el reparto de siempre (95% profesional / 5% KYVA) y su
// liquidación garantizada — la aprobación del registro ES la
// aprobación de la entrega de esa semana.

// ---------- Editor en vivo del sitio (solo súper admin / CEO) ----------
// Overrides de contenido público que el súper admin aplica EN TIEMPO
// REAL desde /ddadmin sin tocar código: cambiar un texto (en español
// y en inglés), reemplazar una imagen (la foto del titular, los
// renders de confianza, KUBI o la portada de una categoría) u ocultar
// una sección completa del inicio. Una fila por elemento editado; sin
// fila, el sitio muestra su contenido original. Para imágenes,
// `value` guarda la clave del blob propio subido por el CEO; para
// secciones, `value` = "hidden" la oculta. Las claves válidas viven en
// SITE_TEXT_KEYS / SITE_IMAGE_KEYS / SITE_BLOCK_KEYS (actions.ts) y el
// registro con etiquetas y valores originales vive en el cliente
// (client/src/cms.ts): ambos lados validan contra la misma lista.

export const siteContent = sqliteTable("site_content", {
  key: text("key").primaryKey(),
  kind: text("kind", { enum: ["text", "image", "block"] })
    .notNull()
    .default("text"),
  // Texto: el reemplazo en español (y `valueEn` en inglés).
  // Imagen: la clave del blob propio. Sección: "hidden" = oculta.
  value: text("value").notNull().default(""),
  valueEn: text("value_en").notNull().default(""),
  updatedById: integer("updated_by_id").notNull().default(0),
  updatedByName: text("updated_by_name").notNull().default(""),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// Historial del editor en vivo: cada cambio de texto, imagen,
// visibilidad o restauración queda registrado con su autor, para que
// el CEO pueda auditar qué se cambió, cuándo y volver atrás con
// "Restaurar original" cuando quiera.

export const siteContentEvents = sqliteTable("site_content_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  actorId: integer("actor_id").notNull(),
  actorName: text("actor_name").notNull().default(""),
  slotKey: text("slot_key").notNull(),
  slotLabel: text("slot_label").notNull().default(""),
  action: text("action", {
    enum: ["text", "image", "hidden", "shown", "restored"],
  }).notNull(),
  detail: text("detail").notNull().default(""),
  createdAt: ts("created_at"),
});

// ---------- Suspension appeals (30-day rule) + lifetime ban ----------
// Owner rule (2026-12-08): a suspended account has 30 days to appeal.
// A successful appeal restores everything exactly (nothing was
// deleted); a rejected appeal — or no appeal in 30 days — deletes the
// account permanently and bans its identifiers for life. The ban list
// stores SHA-256 hashes ONLY, never plaintext identifiers.
export const suspensionAppeals = sqliteTable("suspension_appeals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  // Suspension appeal: the still-existing account. Ban appeal: null
  // (the account was deleted permanently) — the appeal then links to
  // its banned_identities row instead (bannedIdentityId) and carries
  // the contact data the person typed in the public form.
  userId: integer("user_id"),
  kind: text("kind", { enum: ["suspension", "ban"] }).notNull().default("suspension"),
  bannedIdentityId: integer("banned_identity_id"),
  contactUsername: text("contact_username").notNull().default(""),
  contactName: text("contact_name").notNull().default(""),
  contactEmail: text("contact_email").notNull().default(""),
  emailHash: text("email_hash").notNull().default(""),
  suspendedAt: integer("suspended_at", { mode: "timestamp_ms" }),
  appealDeadlineAt: integer("appeal_deadline_at", { mode: "timestamp_ms" }),
  status: text("status", { enum: ["pending", "approved", "rejected", "expired"] })
    .notNull()
    .default("pending"),
  appealText: text("appeal_text").notNull().default(""),
  evidenceBlobKeys: text("evidence_blob_keys").notNull().default("[]"),
  decidedBy: integer("decided_by"),
  decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
  decisionNote: text("decision_note").notNull().default(""),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

export const bannedIdentities = sqliteTable("banned_identities", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  emailHash: text("email_hash").notNull().default(""),
  phoneHash: text("phone_hash").notNull().default(""),
  identityDocHash: text("identity_doc_hash").notNull().default(""),
  bannedAt: ts("banned_at"),
  reason: text("reason").notNull().default(""),
});

export const weeklyLogs = sqliteTable("weekly_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  contractId: integer("contract_id")
    .notNull()
    .references(() => contracts.id),
  professionalId: integer("professional_id")
    .notNull()
    .references(() => users.id),
  clientId: integer("client_id")
    .notNull()
    .references(() => users.id),
  weekStart: text("week_start").notNull(), // YYYY-MM-DD (lunes)
  weekEnd: text("week_end").notNull(), // YYYY-MM-DD (domingo)
  totalSeconds: integer("total_seconds").notNull().default(0),
  totalAmountMxn: integer("total_amount_mxn").notNull().default(0),
  hourlyRateMxn: integer("hourly_rate_mxn").notNull().default(0), // tarifa congelada al enviar
  status: text("status", {
    enum: ["submitted", "approved", "changes_requested", "paid"],
  })
    .notNull()
    .default("submitted"),
  clientNote: text("client_note").notNull().default(""),
  paymentId: integer("payment_id").references(() => payments.id),
  submittedAt: ts("submitted_at"),
  reviewedAt: integer("reviewed_at", { mode: "timestamp_ms" }),
  paidAt: integer("paid_at", { mode: "timestamp_ms" }),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- Server sessions (autenticación real, no solo id) ----------
// A login (email, /admin, /ddadmin, Google or registration) issues ONE
// random session token; only its SHA-256 hash is stored here, with a
// 30-day expiry. The client sends the token as an Authorization header
// on every action call and the production adapter (api/_lib/runtime.ts)
// resolves it to the account before the handler runs: the userId /
// adminId / superAdminId in the request MUST match the session's
// account, so knowing or guessing a numeric account id is no longer
// enough to act as that account (or as KYVA ADMIN). A token is revoked
// on logout; old tokens on other devices keep working until they
// expire or are revoked. No token is ever returned to a client except
// the one issued at sign-in, and the hash can never be reversed into
// a usable token.

export const sessions = sqliteTable("sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  // SHA-256 hex of the token; the raw token exists only in the
  // response that issued it and in the signed-in browser.
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
  revoked: integer("revoked", { mode: "boolean" }).notNull().default(false),
  createdAt: ts("created_at"),
});

// ---------- Form-submission emails to KYVA + CEO copy ----------
// One row PER RECIPIENT for every platform form that must reach KYVA:
// the KYVA contact mailbox (kyvaagency@gmail.com, changeable in
// app_settings) and the CEO's direct copy (dilanduranmtz@gmail.com).
// The two recipients are sent INDEPENDENTLY through Resend and each
// row records its own delivery state (sent / queued / failed with the
// provider's reason), because the free-plan sender can only deliver
// to the Resend account owner's address until a domain is verified:
// the kyvaagency@gmail.com copy will be refused (failed, retryable)
// while the CEO copy delivers. Nothing is ever "sent" in the UI
// unless Resend accepted that exact recipient. The full body is
// stored so a queued/failed row can be re-sent verbatim from KYVA
// ADMIN without the original submission. Password-recovery codes are
// NEVER recorded here: they go only to the account holder's own
// email through their own flow.

export const formSubmissionEmails = sqliteTable("form_submission_emails", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  // Machine key of the form: contact | support | registration |
  // request | proposal | verification | identity_verification |
  // report | dispute | skill_test | invoice | success_story | booking,
  // plus the FASE 7 CEO copies of money events (no KYVA-mailbox twin):
  // payment_contract | payment_weekly_log | payment_subscription |
  // payment_wallet_deposit | payment_contest_prize | contest_winner |
  // contest_refund | contract_refund | escrow_release |
  // withdrawal_request | withdrawal_approved | payout_claim |
  // contest_settlement_claim | referral_reward | booking_cancel_fee.
  form: text("form").notNull(),
  sourceId: integer("source_id").notNull().default(0), // id of the stored row (request, proposal, ...)
  subject: text("subject").notNull().default(""),
  bodyText: text("body_text").notNull().default(""),
  replyTo: text("reply_to").notNull().default(""),
  recipientRole: text("recipient_role", { enum: ["kyva", "ceo"] }).notNull(),
  recipientEmail: text("recipient_email").notNull(),
  status: text("status", { enum: ["sent", "queued", "failed"] })
    .notNull()
    .default("queued"),
  error: text("error").notNull().default(""),
  attempts: integer("attempts").notNull().default(0),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- Transparency emails to users (KYVA 2026-12-09) ----------
// Every event that already notifies a user in-app (proposal, contract,
// payment, subscription, booking, verification, dispute, review, ...)
// ALSO writes one row here and sends the same news by email through
// Resend — the same plain-language text, so a user who never opens
// the app still knows what happened, with amounts, dates, folios and
// what comes next. The row is written FIRST (status "queued") and the
// send updates it to sent/failed, so a failed send never loses the
// notice and KYVA ADMIN can re-send it from the admin panel.
// userId 0 = an unregistered recipient (ban-appeal decision goes to
// the email the appellant typed in the public form; the Contáctanos
// confirmation goes to the visitor's email). Password-recovery codes
// are NEVER recorded here: they go only to the account holder's own
// email through their own flow.
export const userEmails = sqliteTable("user_emails", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  // The user the email is about (0 = unregistered recipient, see above).
  userId: integer("user_id").notNull().default(0),
  // Machine key of the event: proposal | contract | payment |
  // subscription | subscription_expiry_7d | subscription_expired |
  // booking | booking_reminder | verification | dispute | review |
  // review_response | invoice | workspace | referral | security |
  // account | suspension | appeal | ban_appeal_resolved |
  // chat_unread | request_published | report_resolved |
  // contact_confirmation | support_confirmation | nda | skill_test.
  kind: text("kind").notNull(),
  sourceId: integer("source_id").notNull().default(0), // id of the row the event is about (contract, proposal, booking, subscription, ...)
  recipientEmail: text("recipient_email").notNull().default(""),
  subject: text("subject").notNull().default(""),
  bodyText: text("body_text").notNull().default(""),
  replyTo: text("reply_to").notNull().default(""),
  status: text("status", { enum: ["sent", "queued", "failed"] })
    .notNull()
    .default("queued"),
  error: text("error").notNull().default(""),
  attempts: integer("attempts").notNull().default(0),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- Admin audit log (/ddadmin) ----------
// Every administrative action, recorded server-side at the moment it
// happens, with who did it, what they did, when, and on which
// account/record. The super admin reads the unified timeline from
// /ddadmin (this table PLUS the pre-existing admin_account_events and
// site_content_events histories, which predate it). Logging never
// throws: if the insert fails, the admin action still completes and
// the failure is swallowed, so auditing can never block KYVA ADMIN.

export const adminAuditLog = sqliteTable("admin_audit_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  actorId: integer("actor_id").notNull(),
  actorName: text("actor_name").notNull().default(""),
  actorRole: text("actor_role", { enum: ["admin", "super_admin"] })
    .notNull()
    .default("admin"),
  // Stable machine key (user_suspended, verification_approved, ...);
  // the human label is rendered from it in the audit reader.
  action: text("action").notNull(),
  targetType: text("target_type").notNull().default(""),
  targetId: integer("target_id").notNull().default(0),
  targetName: text("target_name").notNull().default(""),
  detail: text("detail").notNull().default(""),
  createdAt: ts("created_at"),
});

// ---------- Retiros wallet -> banco (cobro en vivo) ----------
// Un retiro mueve dinero YA acreditado en la wallet hacia el banco del
// usuario: Stripe Connect (transferencia a su cuenta conectada) o
// PayPal Payouts (a su email de PayPal, en vivo contra PayPal
// producción). El monto es BASE
// (sin IVA). El saldo se debita al APROBAR, no al solicitar; si la
// transferencia externa falla se re-acredita el monto completo.
// idempotency_key es único: un reintento devuelve la fila original.
export const withdrawals = sqliteTable("withdrawals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  amountMxn: integer("amount_mxn").notNull(),
  method: text("method", { enum: ["stripe", "paypal"] }).notNull(),
  destination: text("destination").notNull().default(""), // cuenta Connect o email PayPal (snapshot)
  status: text("status", {
    enum: ["requested", "approved", "processing", "paid", "failed", "rejected", "cancelled"],
  })
    .notNull()
    .default("requested"),
  reference: text("reference").notNull(), // folio KYVA-RET-...
  idempotencyKey: text("idempotency_key").notNull().unique(),
  externalReference: text("external_reference").notNull().default(""), // tr_... o batch id de PayPal
  failureReason: text("failure_reason").notNull().default(""),
  reviewNote: text("review_note").notNull().default(""),
  reviewedBy: integer("reviewed_by"),
  reviewedAt: integer("reviewed_at", { mode: "timestamp_ms" }),
  paidAt: integer("paid_at", { mode: "timestamp_ms" }),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- Eventos de webhook (cobro en vivo) ----------
// Registro de cada evento de Stripe/PayPal recibido, con su id
// externo como clave única: un reintento del proveedor nunca aplica
// el mismo efecto dos veces.
export const webhookEvents = sqliteTable("webhook_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  provider: text("provider", { enum: ["stripe", "paypal"] }).notNull(),
  eventId: text("event_id").notNull(),
  eventType: text("event_type").notNull().default(""),
  processed: integer("processed", { mode: "boolean" }).notNull().default(false),
  error: text("error").notNull().default(""),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- KYVA CONCURSOS (fase 4, migraciones 0051–0052) ----------
// Un concurso es un proyecto con premio: el cliente publica qué
// necesita (ej. diseñar un logo), con premio en dinero, categoría,
// fecha límite y reglas claras. Los profesionales participan con
// entradas; el cliente elige una ganadora. El premio se cobra al
// publicar y queda retenido en KYVA ESCROW hasta que hay ganador o
// se cierra el concurso sin ganador (entonces se reembolsa al
// cliente, 100%). El reparto es el de siempre, 95/5 sobre la BASE:
// el premio es la base y el IVA (16%) se cobra encima, como en los
// contratos (migración 0046); el ganador recibe el 95% del premio
// y KYVA el 5%. La liquidación vive en contest_settlements — una
// tabla espejo de payouts — porque payouts exige contract_id y un
// concurso no es un contrato: nunca se inventa un contrato para
// liquidar un premio.
// Estados del concurso: draft (creado, premio aún sin pagar) ->
// open (premio en escrow, entradas abiertas) -> judging (fecha
// límite cumplida o cierre anticipado, ya no entran más entradas)
// -> awarded (ganador elegido, escrow liberado) | cancelled /
// closed_no_winner (sin ganador, escrow reembolsado). in_review es
// el estado de moderación: la moderación automática marcó el
// concurso y KYVA ADMIN aún no decide; no aparece en el tablero
// público hasta aprobarse.

export const contests = sqliteTable("contests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientId: integer("client_id")
    .notNull()
    .references(() => users.id),
  title: text("title").notNull(),
  category: text("category").notNull(),
  specialty: text("specialty").notNull().default(""),
  description: text("description").notNull().default(""),
  // Reglas claras que el cliente escribe (qué se entrega, formatos,
  // derechos, cuántas revisiones): visibles para todo participante.
  rules: text("rules").notNull().default(""),
  // Premio en MXN: es la BASE (el IVA del 16% se cobra encima al
  // pagar, como en los contratos). Mínimo $500.
  prizeMxn: integer("prize_mxn").notNull(),
  // Fecha límite de entradas (ISO). Pasada la fecha el concurso
  // pasa a `judging` (cierre perezoso en las lecturas).
  deadlineAt: integer("deadline_at", { mode: "timestamp_ms" }).notNull(),
  status: text("status", {
    enum: ["draft", "in_review", "open", "judging", "awarded", "cancelled", "closed_no_winner"],
  })
    .notNull()
    .default("draft"),
  // Moderación (mismo patrón que KYVA STORIES): la lista de
  // bloqueo + IA clasifican título/descripción/reglas. blocked no
  // se publica nunca; flagged queda en `in_review` hasta que
  // KYVA ADMIN decide; passed publica.
  moderationStatus: text("moderation_status", {
    enum: ["passed", "flagged", "blocked"],
  })
    .notNull()
    .default("passed"),
  moderationReason: text("moderation_reason").notNull().default(""),
  // KYVA ESCROW del premio: none (sin pagar) -> held (retenido
  // desde el pago) -> released (ganador elegido) | refunded
  // (cancelado o cerrado sin ganador).
  escrowStatus: text("escrow_status", {
    enum: ["none", "held", "released", "refunded"],
  })
    .notNull()
    .default("none"),
  // Pago del premio (payments, kind "contest") y liquidación
  // (contest_settlements). 0 / NULL mientras no se paga.
  paymentId: integer("payment_id").references(() => payments.id),
  winnerEntryId: integer("winner_entry_id"),
  winnerId: integer("winner_id").references(() => users.id),
  // Motivo de cancelación / cierre sin ganador, visible para los
  // participantes y KYVA ADMIN.
  closeReason: text("close_reason").notNull().default(""),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// Una entrada (participación) de un profesional en un concurso:
// texto + imagen opcional del trabajo. Máximo 3 entradas por
// profesional y concurso (límite del servidor, no solo de la UI).
// Las entradas pasan por la misma moderación que el concurso:
// flagged quedan ocultas para el cliente hasta que KYVA ADMIN las
// aprueba; blocked/rejected nunca se muestran.
export const contestEntries = sqliteTable("contest_entries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  contestId: integer("contest_id")
    .notNull()
    .references(() => contests.id),
  professionalId: integer("professional_id")
    .notNull()
    .references(() => users.id),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  // Imagen del trabajo (blob con clave imposible de adivinar;
  // vacía cuando la entrada es solo texto).
  imageBlobKey: text("image_blob_key").notNull().default(""),
  imageMime: text("image_mime").notNull().default(""),
  status: text("status", {
    enum: ["submitted", "flagged", "rejected", "removed", "winner", "not_selected"],
  })
    .notNull()
    .default("submitted"),
  moderationStatus: text("moderation_status", {
    enum: ["passed", "flagged", "blocked"],
  })
    .notNull()
    .default("passed"),
  moderationReason: text("moderation_reason").notNull().default(""),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// Comentarios y pedidos de revisión sobre una entrada: el cliente
// pide cambios o comenta, y el profesional responde. kind =
// "comment" (comentario) | "revision_request" (pide una revisión).
export const contestComments = sqliteTable("contest_comments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  contestId: integer("contest_id")
    .notNull()
    .references(() => contests.id),
  entryId: integer("entry_id")
    .notNull()
    .references(() => contestEntries.id),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  kind: text("kind", { enum: ["comment", "revision_request"] })
    .notNull()
    .default("comment"),
  body: text("body").notNull(),
  createdAt: ts("created_at"),
});

// Liquidación del premio (espejo de payouts, ver contests): una
// fila por concurso premiado, a nombre del ganador, por el 95%
// neto del premio (base). Nace `held` con el pago del premio y
// pasa a `guaranteed` al elegir ganador; `reversed` solo cuando el
// premio se reembolsa al cliente. El ganador la RECLAMA a su
// KYVA WALLET (claimed_at) y desde ahí la retira a su banco, igual
// que las liquidaciones de contratos (migración 0050).
export const contestSettlements = sqliteTable("contest_settlements", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  paymentId: integer("payment_id")
    .notNull()
    .references(() => payments.id),
  contestId: integer("contest_id")
    .notNull()
    .references(() => contests.id),
  professionalId: integer("professional_id")
    .notNull()
    .references(() => users.id),
  grossMxn: integer("gross_mxn").notNull(), // premio completo (base)
  commissionMxn: integer("commission_mxn").notNull().default(0), // KYVA 5%
  netMxn: integer("net_mxn").notNull().default(0), // ganador 95%
  baseMxn: real("base_mxn").notNull().default(0),
  ivaMxn: real("iva_mxn").notNull().default(0),
  status: text("status", { enum: ["held", "guaranteed", "reversed"] })
    .notNull()
    .default("held"),
  reference: text("reference").notNull(), // folio KYVA-LIQ-…
  stripeTransferId: text("stripe_transfer_id").notNull().default(""),
  claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  withdrawalId: integer("withdrawal_id"),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

// ---------- KYVA API PÚBLICA (fase 5, migraciones 0053–0054) ----------
// Claves de API de solo lectura para que un proveedor o una empresa
// consulte el catálogo público desde su propio programa. El valor
// completo (`kyva_live_…`) se muestra UNA sola vez al crearla y
// NUNCA se guarda en claro: solo `key_prefix` (para encontrar la
// fila), `key_last4` (para reconocerla) y `key_hash` (SHA-256 de
// `salt:clave`, sal aleatoria por clave). Revocar no borra la fila:
// queda como registro y la clave deja de funcionar de inmediato.
// Los contadores de uso (0054) sostienen el límite por clave:
// 100 peticiones por minuto y 10,000 por día.
export const apiKeys = sqliteTable("api_keys", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  name: text("name").notNull(),
  keyPrefix: text("key_prefix").notNull(),
  keyLast4: text("key_last4").notNull(),
  keySalt: text("key_salt").notNull(),
  keyHash: text("key_hash").notNull(),
  scope: text("scope", { enum: ["read"] }).notNull().default("read"),
  status: text("status", { enum: ["active", "revoked"] })
    .notNull()
    .default("active"),
  lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
  createdAt: ts("created_at"),
  revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
});

export const apiKeyMinuteUsage = sqliteTable("api_key_minute_usage", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  apiKeyId: integer("api_key_id")
    .notNull()
    .references(() => apiKeys.id),
  windowStart: integer("window_start").notNull(), // inicio del minuto, ms
  requestCount: integer("request_count").notNull().default(0),
});

export const apiKeyDailyUsage = sqliteTable("api_key_daily_usage", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  apiKeyId: integer("api_key_id")
    .notNull()
    .references(() => apiKeys.id),
  day: text("day").notNull(), // fecha UTC YYYY-MM-DD
  requestCount: integer("request_count").notNull().default(0),
});
