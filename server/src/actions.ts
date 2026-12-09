// KYVA AGENCY — server actions.
// One account, dual role (client + professional). KYVA PAY's provider is
// Stripe Connect: the owner's account is connected, but live charging stays
// in a clearly labeled test mode (status *_test, no real money moves) until
// the owner expressly activates real charges.

import { defineAction, definePrivilegedContracts, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import * as schema from "./schema.js";

// The one host contract KYVA declares (reading the deployment's
// Resend environment) is defined HERE, from the SDK itself — never
// imported from "@space/privileged". That package only exists inside
// the Muse artifact runtime (a tsconfig path alias); on Vercel the
// static import survived into the compiled server bundle and every
// production invocation died at module load with
// ERR_MODULE_NOT_FOUND before any handler could run. The descriptor
// below is byte-identical to the one server/src/privileged.ts
// registers its handler under, so ctx.executePrivileged keeps
// working wherever a privileged runner exists.
const HostContracts = definePrivilegedContracts({
  readResendEnv: {
    request: z.object({}),
    response: z.object({ apiKey: z.string(), from: z.string() }),
  },
});

type Db = ReturnType<Ctx["db"]>;

// ---------- helpers ----------

// ---------- credential security ----------
// Passwords are stored as PBKDF2-HMAC-SHA-256 hashes (v3, see below):
// 210,000 iterations, a random per-user salt and a 256-bit output, so
// identical passwords never produce identical stored values and offline
// guessing is expensive. Older v2 (home-grown iterated mixer) and
// legacy v1 hashes still verify once and are transparently upgraded
// to v3 on the next successful sign-in.

function legacyHash(pw: string): string {
  let h1 = 0xdeadbeef ^ pw.length;
  let h2 = 0x41c6ce57 ^ pw.length;
  const s = `kyva::${pw}::agency`;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16)}${(h1 >>> 0).toString(16)}`;
}

function randomSalt(): string {
  const bytes = new Uint8Array(16);
  try {
    crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function kdfV2(pw: string, salt: string): string {
  let h1 = 0xdeadbeef ^ pw.length;
  let h2 = 0x41c6ce57 ^ pw.length;
  const s = `kyva2::${salt}::${pw}`;
  for (let round = 0; round < 60000; round++) {
    for (let i = 0; i < s.length; i++) {
      const ch = s.charCodeAt(i) ^ (round & 0xff);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch ^ h1, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  }
  return `${(h2 >>> 0).toString(16).padStart(8, "0")}${(h1 >>> 0).toString(16).padStart(8, "0")}`;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(Math.floor(hex.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16) || 0;
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- v3: PBKDF2-HMAC-SHA-256 (WebCrypto) ----------
// The v2 scheme was a home-grown 64-bit iterated mixer: fast to brute
// force with modern hardware and with a tiny output space. v3 stores
// PBKDF2-HMAC-SHA-256 with 210,000 iterations, a 128-bit random salt
// and a 256-bit derived key: `v3$<saltHex>$<iterations>$<digestHex>`.
// Verification accepts v3, v2 and legacy; a successful sign-in against
// an older scheme re-hashes the password to v3 transparently. If the
// runtime ever lacked WebCrypto, hashing falls back to v2 instead of
// breaking sign-in (verification of v3 rows still requires it).
const PBKDF2_ITERATIONS = 210_000;

async function pbkdf2Hex(pw: string, saltHex: string, iterations: number): Promise<string | null> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return null;
    const key = await subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
    const bits = await subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: hexToBytes(saltHex) as unknown as ArrayBuffer, iterations },
      key,
      256,
    );
    return bytesToHex(new Uint8Array(bits));
  } catch {
    return null;
  }
}

async function hashPassword(pw: string): Promise<string> {
  const salt = randomSalt();
  const digest = await pbkdf2Hex(pw, salt, PBKDF2_ITERATIONS);
  if (digest) return `v3$${salt}$${PBKDF2_ITERATIONS}$${digest}`;
  return `v2$${salt}$${kdfV2(pw, salt)}`;
}

/**
 * Burns one full v3 derivation against a fixed salt and discards the
 * result. Login runs it when the email does not exist, so response
 * timing cannot reveal whether an account is registered.
 */
async function burnPasswordCycle(pw: string): Promise<void> {
  await pbkdf2Hex(pw, "6b7976612d73656375726974792d7633", PBKDF2_ITERATIONS);
}

/** Constant-time string comparison for hash checks. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Returns "v3" | "v2" | "legacy" | null — which scheme matched the password. */
async function verifyPassword(pw: string, stored: string): Promise<"v3" | "v2" | "legacy" | null> {
  if (stored.startsWith("v3$")) {
    const parts = stored.split("$");
    const salt = parts[1] ?? "";
    const iterations = Number(parts[2] ?? PBKDF2_ITERATIONS) || PBKDF2_ITERATIONS;
    const digest = parts[3] ?? "";
    const derived = await pbkdf2Hex(pw, salt, iterations);
    return derived !== null && safeEqual(derived, digest) ? "v3" : null;
  }
  if (stored.startsWith("v2$")) {
    const parts = stored.split("$");
    const salt = parts[1] ?? "";
    const digest = parts[2] ?? "";
    return safeEqual(kdfV2(pw, salt), digest) ? "v2" : null;
  }
  return safeEqual(legacyHash(pw), stored) ? "legacy" : null;
}

// ---------- password policy ----------
// Registration rejects the passwords that appear in every public
// breach corpus (plus KYVA-flavoured guesses). Length alone (min 8)
// does not stop "12345678" or "password1" credential stuffing.
const COMMON_PASSWORDS = new Set([
  "12345678", "123456789", "1234567890", "password", "password1", "password123",
  "qwerty123", "qwertyuiop", "11111111", "123123123", "abc12345", "iloveyou",
  "admin123", "letmein123", "welcome123", "mexico123", "kyva1234", "kyvaagency",
  "contrasena", "contraseña", "12345678a", "87654321", "00000000", "facebook",
  "google123", "secreto123", "estrella", "princesa", "chivas123", "america1",
]);

function assertPasswordStrength(pw: string, email: string) {
  const lower = pw.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) {
    throw new Error("Esa contraseña es demasiado común y aparece en filtraciones conocidas. Elige una distinta, con una frase que solo tú sepas.");
  }
  const local = email.split("@")[0] ?? "";
  if (local.length >= 4 && lower.includes(local)) {
    throw new Error("Tu contraseña no puede contener tu correo. Elige una distinta.");
  }
  // Composition policy (owner-defined): a password is only approved
  // when it mixes character classes — at least one lowercase letter,
  // one uppercase letter, one number and one symbol — on top of the
  // per-flow minimum length enforced by each action's schema (8 for
  // registration / password change, 12 for the admin activation). The
  // client shows the same checklist live, requirement by requirement.
  if (!/[a-záéíóúñü]/.test(pw)) {
    throw new Error("Tu contraseña necesita al menos una letra minúscula.");
  }
  if (!/[A-ZÁÉÍÓÚÑÜ]/.test(pw)) {
    throw new Error("Tu contraseña necesita al menos una letra mayúscula.");
  }
  if (!/[0-9]/.test(pw)) {
    throw new Error("Tu contraseña necesita al menos un número.");
  }
  if (!/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]/.test(pw)) {
    throw new Error("Tu contraseña necesita al menos un símbolo (por ejemplo !, #, $ o %).");
  }
}

// ---------- admin credential lockdown ----------
// There is NO default admin password and NO public way to claim the
// admin account. The KYVA ADMIN account is created (and existing
// installs were migrated in 0007/0012) with this sentinel as its stored
// password hash plus mustChangePassword=true: the sentinel matches no
// password in any scheme verifyPassword knows, so sign-in is impossible
// — including with the retired known password "kyva1234". The ONLY door
// is the /admin route: the owner activates the account once with his
// private one-time activation code (only its SHA-256 hash lives in the
// database; the code itself was delivered to the owner out of band and
// is consumed on use) and from then on enters with the unique username
// "dilan.admin" and the strong password he chose. The public email
// login refuses administrator accounts outright.
const LOCKED_PASSWORD_HASH = "locked$admin-setup-required";
const ADMIN_USERNAME = "dilan.admin";
// Super admin (CEO, the platform owner): a SEPARATE admin account
// ("dilan.ceo", is_super_admin=1) with its own door (/ddadmin), its
// own one-time activation code and its own password. It is an admin
// with elevated powers — everything a normal admin can do in /admin,
// PLUS the exclusive power to activate, deactivate and delete ADMIN
// accounts. No normal-admin action may touch any admin account, and
// the super admin can never be suspended or deleted by anyone through
// the panels.
const SUPER_ADMIN_USERNAME = "dilan.ceo";
// The assistant's own super admin account (DÍA): same door (/ddadmin),
// same powers as the CEO's account, its own one-time activation code.
// The name shown in the audit log is "DÍA", so its actions are always
// distinguishable from Dilan's.
const DIA_ADMIN_USERNAME = "dia.admin";
const SUPER_ADMIN_SETUP_MSG =
  "La cuenta de súper admin aún no está activada. Actívala desde la ruta del súper admin (/ddadmin) con tu código de activación de un solo uso y establece ahí tu contraseña.";
const ADMIN_SETUP_REQUIRED_MSG =
  "La cuenta de administrador aún no está activada. Actívala desde la ruta de administración (/admin) con tu código de activación de un solo uso y establece ahí tu contraseña.";

// ---------- Editor en vivo del sitio: claves editables + helpers ----------
// The closed lists of public elements the super admin may edit in
// real time from /ddadmin. The client registry (client/src/cms.ts)
// mirrors these keys with human labels and the original values; the
// server refuses any key outside these lists, so the editor can never
// reach content it was not designed to touch.

const SITE_TEXT_KEYS: string[] = [
  "home.hero.supply", "home.hero.meets", "home.hero.demand", "home.hero.subtitle", "home.hero.kubiCta",
  "home.connect.title", "home.connect.sub",
  "home.available.title", "home.bycategory.title", "home.popular.title",
  "home.trust.title", "home.faq.title", "home.support.title",
  "home.cta.title", "home.cta.body",
  "footer.tagline",
  "plans.hero.line1", "plans.hero.line2", "plans.hero.line3", "plans.hero.sub",
  "support.title", "support.subtitle",
];

const SITE_CATEGORY_SLUGS: string[] = [
  "legal", "salud-psicologia", "diseno", "tecnologia", "hogar-construccion",
  "oficios", "finanzas", "marketing", "fotografia-video", "educacion",
  "eventos", "limpieza", "transporte", "consultoria", "belleza",
];

const SITE_IMAGE_KEYS: string[] = [
  "img.hero.photo", "img.trust.shield", "img.trust.phone", "img.kubi",
  ...SITE_CATEGORY_SLUGS.map((s) => `img.cat.${s}`),
];

const SITE_BLOCK_KEYS: string[] = [
  "block.home.photostrip", "block.home.connects", "block.home.catslider", "block.home.marquee",
  "block.home.available", "block.home.mosaic", "block.home.services", "block.home.requests",
  "block.home.how", "block.home.rules", "block.home.aimatch", "block.home.advantages",
  "block.home.trust", "block.home.faq", "block.home.support", "block.home.cta",
];

/** Gate for every live-editor write: the caller must be THE super admin. */
async function assertSuperAdmin(db: Db, userId: number) {
  const me = (await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1))[0];
  if (!me || me.accountType !== "admin" || !me.isSuperAdmin) {
    throw new Error("Acceso restringido al súper admin (CEO) de KYVA.");
  }
  return me;
}

async function upsertSiteContent(
  db: Db,
  key: string,
  kind: "text" | "image" | "block",
  value: string,
  valueEn: string,
  me: { id: number; name: string },
) {
  const now = new Date();
  const existing = await db.select().from(schema.siteContent).where(eq(schema.siteContent.key, key)).limit(1);
  if (existing.length > 0) {
    await db.update(schema.siteContent)
      .set({ kind, value, valueEn, updatedById: me.id, updatedByName: me.name, updatedAt: now })
      .where(eq(schema.siteContent.key, key));
  } else {
    await db.insert(schema.siteContent).values({
      key, kind, value, valueEn, updatedById: me.id, updatedByName: me.name, createdAt: now, updatedAt: now,
    });
  }
}

async function logSiteContentEvent(
  db: Db,
  me: { id: number; name: string },
  slotKey: string,
  slotLabel: string,
  action: "text" | "image" | "hidden" | "shown" | "restored",
  detail: string,
) {
  await db.insert(schema.siteContentEvents).values({
    actorId: me.id, actorName: me.name, slotKey, slotLabel, action, detail,
  });
}

/** SHA-256 hex digest (WebCrypto) — used to check the activation code. */
async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** CSPRNG 6-digit recovery code (leading zeros kept). */
function randomSixDigitCode(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String((buf[0] ?? 0) % 1_000_000).padStart(6, "0");
}

// ---------- account-state guard ----------
// getSession already drops suspended accounts, but a suspended user
// who kept their account id could still call write actions directly.
// Every sensitive write runs this guard first, so suspension (and
// account deletion) takes effect everywhere at once.
async function assertAccountActive(db: Db, userId: number) {
  const rows = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  const u = rows[0];
  if (!u) throw new Error("La cuenta ya no existe. Inicia sesión de nuevo.");
  if (u.status === "suspended") {
    // Logged in the same anti-abuse feed KYVA ADMIN reviews, so a
    // suspended account probing the API stays visible.
    await db.insert(schema.abuseEvents).values({ actorKey: `user:${userId}`, kind: "suspended_write", blocked: true });
    throw new Error("Esta cuenta está suspendida. Contacta a soporte KYVA.");
  }
  if (u.status === "deleted") {
    throw new Error("Esta cuenta fue eliminada de forma permanente.");
  }
}

// ---------- suspension helpers (status-gating, NEVER deletion) ----------
// A suspended account keeps every row: chats, services, requests,
// proposals, contracts, agenda and files are only hidden/inactive
// while status === "suspended", so an approved appeal restores the
// account exactly as it was. Every money or visibility decision below
// reads status at the moment it runs; nothing here deletes a row.
const SUSPENDED_MSG = "Esta cuenta está suspendida. Contacta a soporte KYVA.";
const SUSPENDED_PEER_MSG =
  "La cuenta de la otra parte está suspendida: esta acción no se puede realizar mientras su cuenta siga suspendida. Si su apelación sale a su favor, todo se restablece como estaba.";
const APPEAL_WINDOW_MS = 30 * 24 * 3600_000;

async function isSuspended(db: Db, userId: number): Promise<boolean> {
  const rows = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  return rows[0]?.status === "suspended";
}

async function assertCounterpartyActive(db: Db, userId: number): Promise<void> {
  if (await isSuspended(db, userId)) throw new Error(SUSPENDED_PEER_MSG);
}

/** Stops every running timer of one contract (server-side duration), used when a contract is cancelled so no orphan time accrues. */
async function stopRunningTimers(db: Db, contractId: number): Promise<void> {
  const entries = await db.select().from(schema.timeEntries).where(eq(schema.timeEntries.contractId, contractId));
  const now = new Date();
  for (const e of entries) {
    if (e.endedAt === null) {
      const durationSec = Math.max(0, Math.floor((now.getTime() - e.startedAt.getTime()) / 1000));
      await db
        .update(schema.timeEntries)
        .set({ endedAt: now, durationSec, updatedAt: now })
        .where(eq(schema.timeEntries.id, e.id));
    }
  }
}

/**
 * Releases held cancellation-fee shares ($80 each) to a reactivated
 * user: bookings where they were the counterparty at cancel time and
 * the share was held instead of credited while they were suspended.
 */
async function releaseHeldCancelFees(db: Db, userId: number): Promise<number> {
  const held = await db.select().from(schema.bookings);
  let released = 0;
  for (const b of held) {
    if ((b.cancelFeeOtherHeld ?? 0) <= 0) continue;
    const recipientId = b.cancelledBy === b.clientId ? b.professionalId : b.clientId;
    if (recipientId !== userId) continue;
    await creditWallet(db, userId, b.cancelFeeOtherHeld);
    await db.update(schema.bookings).set({ cancelFeeOtherHeld: 0 }).where(eq(schema.bookings.id, b.id));
    released += b.cancelFeeOtherHeld;
  }
  return released;
}

// ---------- suspension appeals + lifetime ban (owner rule, 2026-12-08) ----------
// MODEL DECISION (documented): ONE appeals table — suspension_appeals
// with kind "suspension" | "ban" — feeds ONE queue that KYVA ADMIN and
// the súper admin both see and resolve.
//   - Suspension appeal: user_id set (the account still exists),
//     banned_identity_id null, contact fields empty. The user appeals
//     from their (restricted) session within 30 days of suspension.
//   - Ban appeal: user_id null (the account was deleted permanently),
//     banned_identity_id links the banned_identities row when the
//     appellant's email hash matches one, and contact_* carry what the
//     person typed in the PUBLIC form (no session). Approving a ban
//     appeal lifts the veto so the person can register again; the
//     deleted account itself is NEVER restored.
// The ban list stores SHA-256 hashes ONLY — never plaintext identifiers.
function normalizeBanIdentifier(v: string): string {
  return v.trim().toLowerCase();
}

async function hashBanIdentifier(v: string): Promise<string> {
  return sha256Hex(normalizeBanIdentifier(v));
}

async function findBannedIdentity(
  db: Db,
  ids: { email?: string; phone?: string; docNumber?: string },
): Promise<typeof schema.bannedIdentities.$inferSelect | undefined> {
  const rows = await db.select().from(schema.bannedIdentities);
  if (rows.length === 0) return undefined;
  const emailHash = ids.email ? await hashBanIdentifier(ids.email) : "";
  const phoneHash = ids.phone ? await hashBanIdentifier(ids.phone) : "";
  const docHash = ids.docNumber ? await hashBanIdentifier(ids.docNumber) : "";
  return rows.find(
    (r) =>
      (emailHash !== "" && r.emailHash === emailHash) ||
      (phoneHash !== "" && r.phoneHash === phoneHash) ||
      (docHash !== "" && r.identityDocHash === docHash),
  );
}

async function isBannedIdentity(
  db: Db,
  ids: { email?: string; phone?: string; docNumber?: string },
): Promise<boolean> {
  return (await findBannedIdentity(db, ids)) !== undefined;
}

/** Inserts the SHA-256 hashes of the account's identifiers into the lifetime ban list (hashes only, never plaintext). */
async function banUserIdentity(db: Db, u: UserRow, reason: string): Promise<void> {
  const idv = await getIdentity(db, u.id);
  const docNumber = idv?.docNumber || idv?.curp || "";
  await db.insert(schema.bannedIdentities).values({
    emailHash: u.email ? await hashBanIdentifier(u.email) : "",
    phoneHash: u.phone ? await hashBanIdentifier(u.phone) : "",
    identityDocHash: docNumber ? await hashBanIdentifier(docNumber) : "",
    reason,
  });
}

/** Contracts with money still HELD in KYVA ESCROW involving this user (either side). */
async function pendingEscrowContracts(db: Db, userId: number): Promise<ContractRow[]> {
  const rows = await db.select().from(schema.contracts).where(eq(schema.contracts.escrowStatus, "held"));
  return rows.filter((c) => c.clientId === userId || c.professionalId === userId);
}

/**
 * Refunds ONE held-escrow contract in full (100% back to the client,
 * 5% commission and 95% professional net reversed — the same reversal
 * KYVA ADMIN's refund approval performs). Returns false when there is
 * no confirmed payment to reverse, so the caller can refuse instead
 * of deleting money that cannot be returned.
 */
async function refundHeldEscrowContract(db: Db, c: ContractRow, ctx?: Ctx | null): Promise<boolean> {
  const pay = (
    await db
      .select()
      .from(schema.payments)
      .where(and(eq(schema.payments.contractId, c.id), eq(schema.payments.kind, "service"), eq(schema.payments.status, "confirmed_test")))
      .limit(1)
  )[0];
  if (!pay) return false;
  // The client gets back exactly what they paid: the payment minus
  // the KYVA-funded referral discount they never paid (see
  // refundableAmount). Refunding the full amount here would hand the
  // client $100 of KYVA's money.
  const refundable = refundableAmount(pay);
  await db.batch([
    db.update(schema.payments).set({ status: "refunded_test" }).where(eq(schema.payments.id, pay.id)),
    db.update(schema.contracts).set({ status: "refunded", refundFromStatus: "", escrowStatus: "none", updatedAt: new Date() }).where(eq(schema.contracts.id, c.id)),
    db.update(schema.payouts).set({ status: "reversed", updatedAt: new Date() }).where(eq(schema.payouts.paymentId, pay.id)),
  ]);
  await notifyUser(ctx, db, c.clientId, "payment", `Reembolso ejecutado (entorno de pruebas) en “${c.title}”: se te devolvió el 100% de lo que pagaste, ${moneyFmt(refundable)}, a tu método de pago original. Comprobante ${pay.reference}. La cuenta del profesional fue eliminada de forma permanente por KYVA, así que el pago retenido en KYVA ESCROW se te devolvió completo.`, `contract:${c.id}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Reembolso ejecutado (entorno de pruebas) en “${c.title}”: se te devolvió el 100% de lo que pagaste, ${moneyFmt(refundable)}, a tu método de pago original. Comprobante ${pay.reference}. La cuenta del profesional fue eliminada de forma permanente por KYVA, así que el pago retenido en KYVA ESCROW se te devolvió completo.` });
  return true;
}

/**
 * PERMANENT deletion (rejected appeal or 30 days without an appeal).
 * Order matters and is enforced by the callers, never skipped:
 *   1. Held escrow is refunded to the client FIRST (100%, both shares
 *      reversed). If any held contract cannot be refunded, this throws
 *      BEFORE anything is deleted and the caller refuses.
 *   2. Held cancellation-fee shares ($80) owed to this user go back to
 *      the canceller who paid them.
 *   3. The identifiers are banned for life (hashes only).
 *   4. Personal content is deleted (profile, services, requests,
 *      proposals, messages, files/blobs incl. INE/cédula, identity
 *      data). Financial/audit rows are PRESERVED as platform records:
 *      payments, payouts, contracts (financial rows), weekly logs,
 *      invoices, admin_audit_log, form_submission_emails and the
 *      appeals themselves stay, with free-text personal content
 *      blanked (contract scope/deliverables, CFDI receptor data).
 *   5. The account row itself is ANONYMIZED IN PLACE (see step 5):
 *      erasing the row is impossible without breaking every foreign
 *      key the preserved records point at (contracts, payments,
 *      payouts, subscriptions, sessions… — all REFERENCES users(id)
 *      with FK enforcement on, and setting them to 0 violates it).
 *      No name, email, phone, location, avatar or password survives;
 *      the status becomes "deleted" and the account can never sign in
 *      or be reactivated. From the person's side the account is gone
 *      for good; the row is only a key for the preserved money trail.
 */
async function deleteAccountPermanently(
  db: Db,
  ctx: Ctx,
  userId: number,
  reason: string,
): Promise<{ refundedContracts: number[] }> {
  const u = (await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1))[0];
  if (!u) return { refundedContracts: [] };
  // 1. Escrow guard: resolve FIRST, or refuse by throwing.
  const held = await pendingEscrowContracts(db, userId);
  const refundedContracts: number[] = [];
  for (const c of held) {
    const ok = await refundHeldEscrowContract(db, c, ctx);
    if (!ok) {
      throw new Error(
        `No se puede eliminar esta cuenta: la contratación “${c.title}” tiene un pago retenido en KYVA ESCROW sin un pago confirmado que reembolsar. Resuelve el escrow manualmente en KYVA ADMIN antes de eliminar la cuenta.`,
      );
    }
    refundedContracts.push(c.id);
  }
  // 2. Held $80 cancel-fee shares owed to this user return to whoever paid them.
  const allBookings = await db.select().from(schema.bookings);
  for (const b of allBookings) {
    if ((b.cancelFeeOtherHeld ?? 0) <= 0) continue;
    const recipientId = b.cancelledBy === b.clientId ? b.professionalId : b.clientId;
    if (recipientId !== userId || !b.cancelledBy) continue;
    await creditWallet(db, b.cancelledBy, b.cancelFeeOtherHeld);
    await db.update(schema.bookings).set({ cancelFeeOtherHeld: 0 }).where(eq(schema.bookings.id, b.id));
  }
  // 3. Lifetime ban (hashes only).
  await banUserIdentity(db, u, reason);
  // Collect every owned blob key before the rows go away.
  const blobKeys: string[] = [];
  if (u.avatarBlobKey) blobKeys.push(u.avatarBlobKey);
  const profRows = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, userId));
  for (const p of profRows) if (p.bannerBlobKey) blobKeys.push(p.bannerBlobKey);
  const verRows = await db.select().from(schema.verifications).where(eq(schema.verifications.userId, userId));
  for (const v of verRows) if (v.cedulaBlobKey) blobKeys.push(v.cedulaBlobKey);
  const idv = await getIdentity(db, userId);
  if (idv?.frontBlobKey) blobKeys.push(idv.frontBlobKey);
  if (idv?.backBlobKey) blobKeys.push(idv.backBlobKey);
  const proofRows = await db.select().from(schema.paymentVerifications).where(eq(schema.paymentVerifications.userId, userId));
  for (const v of proofRows) if (v.proofBlobKey) blobKeys.push(v.proofBlobKey);
  const myStories = await db.select().from(schema.successStories).where(eq(schema.successStories.userId, userId));
  for (const st of myStories) if (st.mediaBlobKey) blobKeys.push(st.mediaBlobKey);
  const myReviews = await db.select().from(schema.reviews).where(or(eq(schema.reviews.clientId, userId), eq(schema.reviews.professionalId, userId)));
  for (const r of myReviews) {
    try {
      const keys = JSON.parse(r.imageKeys || "[]") as unknown;
      if (Array.isArray(keys)) for (const k of keys) if (typeof k === "string" && k) blobKeys.push(k);
    } catch { /* corrupt keys degrade to none */ }
  }
  const myConvs = await db.select().from(schema.conversations).where(or(eq(schema.conversations.clientId, userId), eq(schema.conversations.professionalId, userId)));
  if (myConvs.length > 0) {
    const msgs = await db.select().from(schema.messages).where(inArray(schema.messages.conversationId, myConvs.map((c) => c.id)));
    for (const m of msgs) {
      if (m.imageBlobKey) blobKeys.push(m.imageBlobKey);
      if (m.audioBlobKey) blobKeys.push(m.audioBlobKey);
      if (m.fileBlobKey) blobKeys.push(m.fileBlobKey);
    }
  }
  const myAppeals = await db.select().from(schema.suspensionAppeals).where(eq(schema.suspensionAppeals.userId, userId));
  for (const a of myAppeals) {
    try {
      const keys = JSON.parse(a.evidenceBlobKeys || "[]") as unknown;
      if (Array.isArray(keys)) for (const k of keys) if (typeof k === "string" && k) blobKeys.push(k);
    } catch { /* corrupt keys degrade to none */ }
  }
  // 4a. Financial/audit rows are PRESERVED as platform records and
  // keep pointing at this account's row (step 5 anonymizes it in
  // place): every one of them REFERENCES users(id) with FK enforcement
  // on, so blanking the reference to 0 would throw
  // SQLITE_CONSTRAINT_FOREIGNKEY and abort the deletion halfway (the
  // exact failure the sandbox caught: ban inserted, account alive).
  // Only free-text personal content is blanked here.
  const myContracts = await db.select().from(schema.contracts).where(or(eq(schema.contracts.clientId, userId), eq(schema.contracts.professionalId, userId)));
  for (const c of myContracts) {
    await db
      .update(schema.contracts)
      .set({ scope: "", deliverables: "" })
      .where(eq(schema.contracts.id, c.id));
  }
  await db.update(schema.invoices).set({ receptorRfc: "", receptorRazonSocial: "", receptorRegimen: "", receptorCp: "" }).where(or(eq(schema.invoices.clientId, userId), eq(schema.invoices.professionalId, userId)));
  // 4b. Delete personal content — in DEPENDENCY order. SQLite
  // enforces foreign keys on every connection, so a child row must go
  // before its parent; the sandbox caught this twice (first the
  // contracts → 0 update, then profiles blocked by bookings/stories
  // still referencing them). Preserved contracts keep their money
  // rows but lose the link to content that is about to be deleted
  // (proposalId/serviceId are nullable on contracts).
  // 4b-1. Unlink preserved contracts from this user's proposals/services.
  await db.update(schema.contracts).set({ proposalId: null }).where(eq(schema.contracts.professionalId, userId));
  await db.update(schema.contracts).set({ serviceId: null }).where(eq(schema.contracts.professionalId, userId));
  // 4b-2. Conversations: signals + conference summaries reference
  // calls, conferences reference conversations too — all of them go
  // before messages/calls, and conversations go before requests
  // (conversations.request_id references requests).
  for (const c of myConvs) {
    const callRows = await db.select({ id: schema.calls.id }).from(schema.calls).where(eq(schema.calls.conversationId, c.id));
    for (const cl of callRows) {
      await db.delete(schema.callSignals).where(eq(schema.callSignals.callId, cl.id));
      await db.delete(schema.conferences).where(eq(schema.conferences.callId, cl.id));
    }
    await db.delete(schema.conferences).where(eq(schema.conferences.conversationId, c.id));
    await db.delete(schema.messages).where(eq(schema.messages.conversationId, c.id));
    await db.delete(schema.calls).where(eq(schema.calls.conversationId, c.id));
    await db.delete(schema.conversations).where(eq(schema.conversations.id, c.id));
  }
  // Sweep for call rows not tied to a conversation of this user.
  const sweptCalls = await db.select({ id: schema.calls.id }).from(schema.calls).where(or(eq(schema.calls.callerId, userId), eq(schema.calls.calleeId, userId)));
  for (const cl of sweptCalls) {
    await db.delete(schema.callSignals).where(eq(schema.callSignals.callId, cl.id));
    await db.delete(schema.conferences).where(eq(schema.conferences.callId, cl.id));
  }
  await db.delete(schema.callSignals).where(eq(schema.callSignals.senderId, userId));
  await db.delete(schema.conferences).where(or(eq(schema.conferences.createdById, userId), eq(schema.conferences.otherId, userId)));
  await db.delete(schema.calls).where(or(eq(schema.calls.callerId, userId), eq(schema.calls.calleeId, userId)));
  // 4b-3. Bookings (agenda) go before profiles/services: they
  // reference both. Held $80 shares were already returned in step 2.
  await db.delete(schema.bookings).where(or(eq(schema.bookings.clientId, userId), eq(schema.bookings.professionalId, userId)));
  // 4b-4. Requests + proposals (proposals first; the contract link to
  // this user's proposals was already nulled in 4b-1).
  const myRequests = await db.select().from(schema.requests).where(eq(schema.requests.clientId, userId));
  for (const r of myRequests) {
    await db.delete(schema.proposals).where(eq(schema.proposals.requestId, r.id));
    await db.delete(schema.requests).where(eq(schema.requests.id, r.id));
  }
  await db.delete(schema.proposals).where(eq(schema.proposals.professionalId, userId));
  // 4b-5. Stories (likes first — stories reference profiles).
  for (const st of myStories) {
    await db.delete(schema.successStoryLikes).where(eq(schema.successStoryLikes.storyId, st.id));
  }
  await db.delete(schema.successStories).where(eq(schema.successStories.userId, userId));
  await db.delete(schema.successStoryLikes).where(eq(schema.successStoryLikes.userId, userId));
  // 4b-6. Profiles last among the public content: services, views and
  // favorites reference them (bookings already gone in 4b-3).
  for (const p of profRows) {
    await db.delete(schema.services).where(eq(schema.services.profileId, p.id));
    await db.delete(schema.profileViews).where(eq(schema.profileViews.profileId, p.id));
    await db.delete(schema.favorites).where(eq(schema.favorites.profileId, p.id));
    await db.delete(schema.profiles).where(eq(schema.profiles.id, p.id));
  }
  // 4b-7. Everything else (no inbound foreign keys).
  await db.delete(schema.favorites).where(eq(schema.favorites.userId, userId));
  await db.delete(schema.reviews).where(or(eq(schema.reviews.clientId, userId), eq(schema.reviews.professionalId, userId)));
  await db.delete(schema.notifications).where(eq(schema.notifications.userId, userId));
  await db.delete(schema.passwordResets).where(eq(schema.passwordResets.userId, userId));
  await db.delete(schema.verifications).where(eq(schema.verifications.userId, userId));
  await db.delete(schema.identityVerifications).where(eq(schema.identityVerifications.userId, userId));
  await db.delete(schema.fiscalProfiles).where(eq(schema.fiscalProfiles.userId, userId));
  await db.delete(schema.savedSearches).where(eq(schema.savedSearches.userId, userId));
  await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.userId, userId));
  await db.delete(schema.skillTests).where(eq(schema.skillTests.userId, userId));
  await db.delete(schema.recurringPlans).where(or(eq(schema.recurringPlans.clientId, userId), eq(schema.recurringPlans.professionalId, userId)));
  await revokeSessions(db, userId);
  // 5. Anonymize the account row in place (see the doc comment above):
  // the person is gone for good — no name, email, phone, location,
  // avatar or password survives, status "deleted" can never sign in
  // (resolveSession requires "active", assertAccountActive rejects
  // "deleted") and can never be reactivated — but the row stays so
  // the preserved financial/audit records keep valid foreign keys.
  await db
    .update(schema.users)
    .set({
      name: "Cuenta eliminada",
      email: `eliminada-${userId}@kyva.internal`,
      username: "",
      phone: "",
      location: "",
      passwordHash: LOCKED_PASSWORD_HASH,
      status: "deleted",
      suspendedAt: null,
      suspensionReason: "",
      appealDeadlineAt: null,
      avatarBlobKey: "",
      emailVerified: false,
      phoneVerified: false,
      mustChangePassword: true,
    })
    .where(eq(schema.users.id, userId));
  // 6. Delete owned blobs (best-effort: a missing blob never blocks the deletion).
  for (const key of blobKeys) {
    try { await ctx.blobs.delete(key); } catch { /* best-effort */ }
  }
  return { refundedContracts };
}

/**
 * Lazy expiry pass: accounts suspended 30+ days ago with NO appeal
 * filed are deleted permanently + banned for life — the same outcome
 * as a rejected appeal (owner-confirmed interpretation: the deadline
 * is to APPEAL; decision time after a timely appeal is not capped, so
 * a pending appeal never expires). Runs on bootstrap and on
 * appeals-queue reads; one blocked account (unresolvable escrow) is
 * skipped and left for KYVA ADMIN instead of failing the pass.
 */
async function processExpiredSuspensions(db: Db, ctx: Ctx): Promise<number> {
  const rows = await db.select().from(schema.users).where(eq(schema.users.status, "suspended"));
  let deleted = 0;
  for (const u of rows) {
    if (!u.appealDeadlineAt || u.appealDeadlineAt.getTime() > Date.now()) continue;
    const pending = await db
      .select()
      .from(schema.suspensionAppeals)
      .where(and(eq(schema.suspensionAppeals.userId, u.id), eq(schema.suspensionAppeals.kind, "suspension"), eq(schema.suspensionAppeals.status, "pending")));
    if (pending.length > 0) continue;
    try {
      await deleteAccountPermanently(db, ctx, u.id, "expired");
      await logAdminAction(db, {
        actorId: 0,
        actorName: "KYVA (sistema)",
        actorRole: "admin",
        action: "appeal_expired",
        targetType: "user",
        targetId: u.id,
        targetName: u.name,
        detail: "30 días sin apelar: cuenta eliminada de forma permanente y vetada de por vida.",
      });
      deleted++;
    } catch {
      // Unresolvable escrow (or any other blocker) leaves the account
      // suspended for KYVA ADMIN to resolve by hand.
      continue;
    }
  }
  return deleted;
}

// ---------- KYVA PAY provider (Stripe Connect) ----------
// Chosen provider: Stripe Connect. The owner's Stripe account is connected
// and ready, but live charging stays OFF until the owner expressly
// activates it: the adapter runs in a clearly labeled test mode, payments
// are recorded with the production split model (contracts: 5% KYVA
// commission / 95% professional net; subscriptions: 100% KYVA) and no real
// money moves and no real charges are made. When the owner activates live
// mode, the same split maps to Connect destination charges
// (application_fee_amount = commission, transfer to the professional's
// connected account = net) and subscriptions land whole in the platform
// account. KYVA never stores card or bank-account numbers.
const PAYMENT_PROVIDER = {
  name: "Stripe Connect",
  accountConnected: true,
  liveCharges: false,
  mode: "test" as "test" | "live",
  commissionRate: 0.05,
};

function splitServicePayment(amount: number): { commission: number; proNet: number } {
  const commission = Math.round(amount * PAYMENT_PROVIDER.commissionRate);
  return { commission, proNet: amount - commission };
}

// ---------- KYVA WALLET deposits ----------
// Clients can fund their KYVA WALLET; every deposit carries a transparent
// 2% deposit fee for KYVA and the net lands in the wallet balance.
const WALLET_DEPOSIT_FEE_RATE = 0.02;

// ---------- KYVA ESCROW + referrals + shared settlement ----------
// One settlement path for every contract charge (checkout, recurring
// plans): the payment row, the professional's settlement row and the
// contract state are always written together, with the escrow double
// track decided from real history at charge time.

const ESCROW_AUTO_RELEASE_MS = 48 * 3600_000;
const REFERRAL_REWARD_MXN = 100; // credited to EACH side, real wallet money
const REFERRAL_DISCOUNT_MXN = 100; // invited user's first-hire discount

type ContractRow = typeof schema.contracts.$inferSelect;

const moneyFmt = (n: number) => `$${n.toLocaleString("es-MX")} MXN`;

/** Credits real money to a user's KYVA WALLET balance. */
async function creditWallet(db: Db, userId: number, amount: number): Promise<number> {
  const rows = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  const balance = (rows[0]?.walletBalanceMxn ?? 0) + amount;
  await db.update(schema.users).set({ walletBalanceMxn: balance }).where(eq(schema.users.id, userId));
  return balance;
}

/**
 * Escrow track decision, from real rows only: the IMMEDIATE track
 * (settlement born guaranteed, as KYVA has always done) applies when
 * the professional has a verified track record — cédula profesional
 * comprobada AND at least one completed contract — or when this exact
 * client–professional pair already completed a contract together.
 * Every new relationship starts on the ESCROW track.
 */
async function isImmediateTrack(db: Db, clientId: number, professionalId: number): Promise<boolean> {
  const pair = await db
    .select({ id: schema.contracts.id })
    .from(schema.contracts)
    .where(
      and(
        eq(schema.contracts.clientId, clientId),
        eq(schema.contracts.professionalId, professionalId),
        eq(schema.contracts.status, "completed"),
      ),
    )
    .limit(1);
  if (pair.length > 0) return true;
  const prof = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, professionalId)).limit(1);
  if (!prof[0]?.credentialsReviewed) return false;
  return (await completedContractsCount(db, professionalId)) >= 1;
}

/**
 * The shared KYVA PAY settlement: records the payment (with the
 * referral discount when the payer is an invited user on their first
 * hire — KYVA funds it, the professional's 95% is computed on the full
 * agreed amount), creates the professional's settlement (guaranteed on
 * the immediate track, held on the escrow track), moves the contract
 * to `paid` and notifies both parties with the full breakdown.
 */
type PayMethod = "card" | "spei" | "mercadopago" | "oxxo";

async function settleContractPayment(
  db: Db,
  contract: ContractRow,
  payerId: number,
  method: PayMethod,
  ctx?: Ctx | null,
): Promise<{ paymentId: number; reference: string; commission: number; proNet: number; payoutId: number; payoutReference: string; mode: "immediate" | "escrow"; discountApplied: number }> {
  // THE settlement funnel: every contract charge (KYVA PAY card,
  // Mercado Pago confirmation, SPEI/OXXO admin approval, recurring
  // charges) flows through here. A suspended professional is never
  // paid — not even a held payout — and a suspended payer never pays.
  if (await isSuspended(db, contract.professionalId)) {
    throw new Error("El profesional de esta contratación está suspendido: el pago no se puede liquidar mientras su cuenta siga suspendida. Si su apelación sale a su favor, podrás pagar de nuevo.");
  }
  if (await isSuspended(db, payerId)) throw new Error(SUSPENDED_MSG);
  // THE FUNNEL GUARDS ITSELF (audit 2026-12-08): every caller used to
  // check `pending_payment` on its own copy of the row, so two
  // concurrent checkouts could both pass the check and settle the same
  // contract twice — the professional paid 95% twice and KYVA's 5%
  // counted twice. The funnel now re-reads the contract and refuses
  // anything that is not still pending payment, and refuses when a
  // confirmed payment already exists for it. No second settlement can
  // enter through any rail.
  const fresh = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, contract.id)).limit(1))[0];
  if (!fresh || fresh.status !== "pending_payment") {
    throw new Error("Esta contratación ya no está pendiente de pago: el pago ya se registró por otro canal o la contratación cambió de estado.");
  }
  const existingConfirmed = await db
    .select({ id: schema.payments.id })
    .from(schema.payments)
    .where(and(eq(schema.payments.contractId, contract.id), eq(schema.payments.status, "confirmed_test")))
    .limit(1);
  if (existingConfirmed.length > 0) {
    throw new Error("Este pago ya fue registrado (protección contra pagos duplicados).");
  }
  const immediate = await isImmediateTrack(db, contract.clientId, contract.professionalId);
  const mode: "immediate" | "escrow" = immediate ? "immediate" : "escrow";
  const { commission, proNet } = splitServicePayment(contract.amount);
  // Referral discount: an invited user who has not spent it yet gets
  // REFERRAL_DISCOUNT_MXN off this first hire. KYVA funds the discount:
  // the payment row records the full agreed amount and the discount
  // separately, so the split and the professional's net never shrink.
  let discountApplied = 0;
  let referralRow: typeof schema.referrals.$inferSelect | undefined;
  const refRows = await db.select().from(schema.referrals).where(eq(schema.referrals.referredId, payerId)).limit(1);
  if (refRows[0] && !refRows[0].discountUsed && contract.amount > REFERRAL_DISCOUNT_MXN) {
    discountApplied = REFERRAL_DISCOUNT_MXN;
    referralRow = refRows[0];
  }
  const reference = ref("KYVA-PAY");
  const [pay] = await db
    .insert(schema.payments)
    .values({
      userId: payerId,
      counterpartyId: contract.professionalId,
      kind: "service",
      contractId: contract.id,
      amount: contract.amount,
      method,
      status: "confirmed_test",
      reference,
      commissionMxn: commission,
      proNetMxn: proNet,
      referralDiscountMxn: discountApplied,
    })
    .returning({ id: schema.payments.id });
  if (referralRow) {
    await db.update(schema.referrals).set({ discountUsed: true }).where(eq(schema.referrals.id, referralRow.id));
  }
  const payoutReference = ref("KYVA-LIQ");
  const [payout] = await db
    .insert(schema.payouts)
    .values({
      paymentId: pay!.id,
      professionalId: contract.professionalId,
      contractId: contract.id,
      grossMxn: contract.amount,
      commissionMxn: commission,
      netMxn: proNet,
      status: mode === "immediate" ? "guaranteed" : "held",
      reference: payoutReference,
    })
    .returning({ id: schema.payouts.id });
  await db
    .update(schema.contracts)
    .set({
      status: "paid",
      paymentMode: mode,
      escrowStatus: mode === "immediate" ? "none" : "held",
      updatedAt: new Date(),
    })
    .where(eq(schema.contracts.id, contract.id));
  if (mode === "immediate") {
    await notifyUser(ctx, db, contract.professionalId, "payment", `Pago confirmado (entorno de pruebas): ${moneyFmt(contract.amount)} por “${contract.title}”. Tu liquidación neta de ${moneyFmt(proNet)} (95%) quedó GARANTIZADA y registrada a tu nombre con el folio ${payoutReference}; la comisión KYVA del 5% es ${moneyFmt(commission)}. Puedes verla en KYVA WALLET.`, `contract:${contract.id}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Pago confirmado (entorno de pruebas): ${moneyFmt(contract.amount)} por “${contract.title}”. Tu liquidación neta de ${moneyFmt(proNet)} (95%) quedó GARANTIZADA y registrada a tu nombre con el folio ${payoutReference}; la comisión KYVA del 5% es ${moneyFmt(commission)}. Puedes verla en KYVA WALLET.` });
    await notifyUser(ctx, db, payerId, "payment", `Pago registrado (entorno de pruebas): ${moneyFmt(contract.amount)} por “${contract.title}”. Comprobante ${reference}. La liquidación del profesional (95%, ${moneyFmt(proNet)}) quedó garantizada con el folio ${payoutReference}; KYVA retiene solo su comisión del 5% (${moneyFmt(commission)}).${discountApplied > 0 ? ` Se aplicó tu descuento de referido de ${moneyFmt(discountApplied)}: pagas ${moneyFmt(contract.amount - discountApplied)} en total y KYVA cubre la diferencia.` : ""}`, `contract:${contract.id}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Pago registrado (entorno de pruebas): ${moneyFmt(contract.amount)} por “${contract.title}”. Comprobante ${reference}. La liquidación del profesional (95%, ${moneyFmt(proNet)}) quedó garantizada con el folio ${payoutReference}; KYVA retiene solo su comisión del 5% (${moneyFmt(commission)}).${discountApplied > 0 ? ` Se aplicó tu descuento de referido de ${moneyFmt(discountApplied)}: pagas ${moneyFmt(contract.amount - discountApplied)} en total y KYVA cubre la diferencia.` : ""}` });
  } else {
    await notifyUser(ctx, db, contract.professionalId, "payment", `Pago protegido confirmado (entorno de pruebas): ${moneyFmt(contract.amount)} por “${contract.title}”. Como es una relación nueva, tu liquidación neta de ${moneyFmt(proNet)} (95%, folio ${payoutReference}) quedó RETENIDA en KYVA ESCROW: se libera en cuanto el cliente apruebe tu entrega o automáticamente 48 horas después de que la marques entregada. La comisión KYVA del 5% es ${moneyFmt(commission)}.`, `contract:${contract.id}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Pago protegido confirmado (entorno de pruebas): ${moneyFmt(contract.amount)} por “${contract.title}”. Como es una relación nueva, tu liquidación neta de ${moneyFmt(proNet)} (95%, folio ${payoutReference}) quedó RETENIDA en KYVA ESCROW: se libera en cuanto el cliente apruebe tu entrega o automáticamente 48 horas después de que la marques entregada. La comisión KYVA del 5% es ${moneyFmt(commission)}.` });
    await notifyUser(ctx, db, payerId, "payment", `Pago protegido registrado (entorno de pruebas): ${moneyFmt(contract.amount)} por “${contract.title}”. Comprobante ${reference}. Tu dinero queda protegido con KYVA ESCROW: el profesional recibe su 95% (${moneyFmt(proNet)}) solo cuando apruebes la entrega, o automáticamente 48 horas después de la entrega si no respondes.${discountApplied > 0 ? ` Se aplicó tu descuento de referido de ${moneyFmt(discountApplied)}: pagas ${moneyFmt(contract.amount - discountApplied)} en total y KYVA cubre la diferencia.` : ""}`, `contract:${contract.id}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Pago protegido registrado (entorno de pruebas): ${moneyFmt(contract.amount)} por “${contract.title}”. Comprobante ${reference}. Tu dinero queda protegido con KYVA ESCROW: el profesional recibe su 95% (${moneyFmt(proNet)}) solo cuando apruebes la entrega, o automáticamente 48 horas después de la entrega si no respondes.${discountApplied > 0 ? ` Se aplicó tu descuento de referido de ${moneyFmt(discountApplied)}: pagas ${moneyFmt(contract.amount - discountApplied)} en total y KYVA cubre la diferencia.` : ""}` });
  }
  return { paymentId: pay!.id, reference, commission, proNet, payoutId: payout!.id, payoutReference, mode, discountApplied };
}

/** Releases a held escrow settlement to the professional (idempotent). */
async function releaseEscrow(db: Db, contract: ContractRow, auto: boolean, ctx?: Ctx | null): Promise<boolean> {
  if (contract.escrowStatus !== "held") return false;
  // A suspended professional's escrow stays held: the lazy auto-release
  // pass skips it and releases it only after reactivation.
  if (await isSuspended(db, contract.professionalId)) return false;
  const pay = (
    await db
      .select()
      .from(schema.payments)
      .where(and(eq(schema.payments.contractId, contract.id), eq(schema.payments.status, "confirmed_test")))
      .limit(1)
  )[0];
  if (!pay) return false;
  await db
    .update(schema.payouts)
    .set({ status: "guaranteed", updatedAt: new Date() })
    .where(and(eq(schema.payouts.paymentId, pay.id), eq(schema.payouts.status, "held")));
  // Conditional flip: only a still-held escrow becomes released. A
  // concurrent second release finds escrowStatus already moved and
  // changes nothing (the payout flip above is conditional too), so the
  // professional is never notified — or counted — twice.
  await db
    .update(schema.contracts)
    .set({ escrowStatus: auto ? "auto_released" : "released", updatedAt: new Date() })
    .where(and(eq(schema.contracts.id, contract.id), eq(schema.contracts.escrowStatus, "held")));
  const net = pay.proNetMxn > 0 ? pay.proNetMxn : splitServicePayment(pay.amount).proNet;
  await notifyUser(ctx, db, contract.professionalId, "payment", auto
    ? `KYVA ESCROW liberó tu liquidación de “${contract.title}”: pasaron 48 horas desde la entrega sin respuesta del cliente, así que tu neto de ${moneyFmt(net)} (95%) quedó GARANTIZADO a tu nombre.`
    : `El cliente aprobó la entrega de “${contract.title}”: tu liquidación retenida de ${moneyFmt(net)} (95%) quedó GARANTIZADA a tu nombre en KYVA WALLET.`, `contract:${contract.id}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: auto
    ? `KYVA ESCROW liberó tu liquidación de “${contract.title}”: pasaron 48 horas desde la entrega sin respuesta del cliente, así que tu neto de ${moneyFmt(net)} (95%) quedó GARANTIZADO a tu nombre.`
    : `El cliente aprobó la entrega de “${contract.title}”: tu liquidación retenida de ${moneyFmt(net)} (95%) quedó GARANTIZADA a tu nombre en KYVA WALLET.` });
  await notifyUser(ctx, db, contract.clientId, "payment", auto
    ? `KYVA ESCROW liberó automáticamente el pago de “${contract.title}” al cumplirse 48 horas desde la entrega sin tu respuesta. Si algo salió mal, aún puedes abrir una disputa en KYVA RESOLVE.`
    : `Liberaste el pago protegido de “${contract.title}”: el profesional ya tiene garantizado su 95% (${moneyFmt(net)}).`, `contract:${contract.id}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: auto
    ? `KYVA ESCROW liberó automáticamente el pago de “${contract.title}” al cumplirse 48 horas desde la entrega sin tu respuesta. Si algo salió mal, aún puedes abrir una disputa en KYVA RESOLVE.`
    : `Liberaste el pago protegido de “${contract.title}”: el profesional ya tiene garantizado su 95% (${moneyFmt(net)}).` });
  return true;
}

/**
 * Fires every due escrow auto-release (delivery + 48 h without a
 * client response). Runs lazily at the top of the reads that show
 * escrow state, so the release is real without a background daemon.
 */
async function processEscrowAutoReleases(db: Db, ctx?: Ctx | null): Promise<void> {
  const held = await db
    .select()
    .from(schema.contracts)
    .where(and(eq(schema.contracts.escrowStatus, "held"), inArray(schema.contracts.status, ["delivered", "completed"])));
  const now = Date.now();
  for (const c of held) {
    if (c.status === "completed" || (c.deliveredAt && now - c.deliveredAt.getTime() >= ESCROW_AUTO_RELEASE_MS)) {
      await releaseEscrow(db, c, true, ctx);
    }
  }
}

/**
 * Referral reward: when an invited user completes their FIRST hire,
 * both the referrer and the invited user are credited real money in
 * their KYVA WALLET balance and notified. Runs once per referral row.
 */
async function maybeRewardReferral(db: Db, clientId: number, ctx?: Ctx | null): Promise<void> {
  const rows = await db.select().from(schema.referrals).where(eq(schema.referrals.referredId, clientId)).limit(1);
  const r = rows[0];
  if (!r || r.status !== "invited") return;
  const completed = await db
    .select({ id: schema.contracts.id })
    .from(schema.contracts)
    .where(and(eq(schema.contracts.clientId, clientId), eq(schema.contracts.status, "completed")));
  if (completed.length === 0) return;
  // Both sides must be active to be credited: a suspended side is
  // NOT marked rewarded, so the reward is retried after reactivation
  // instead of silently vanishing.
  if ((await isSuspended(db, r.referrerId)) || (await isSuspended(db, clientId))) return;
  await db
    .update(schema.referrals)
    .set({ status: "rewarded", rewardMxn: REFERRAL_REWARD_MXN, rewardedAt: new Date() })
    .where(eq(schema.referrals.id, r.id));
  await creditWallet(db, r.referrerId, REFERRAL_REWARD_MXN);
  await creditWallet(db, clientId, REFERRAL_REWARD_MXN);
  const guest = await db.select().from(schema.users).where(eq(schema.users.id, clientId)).limit(1);
  await notifyUser(ctx, db, r.referrerId, "referral", `¡Tu invitado ${guest[0]?.name ?? ""} completó su primera contratación en KYVA! Te acreditamos ${moneyFmt(REFERRAL_REWARD_MXN)} reales en tu KYVA WALLET (no son créditos: no vencen).`, "wallet", { kind: "referral", subject: "KYVA WALLET: tu recompensa de referido", bodyText: `¡Tu invitado ${guest[0]?.name ?? ""} completó su primera contratación en KYVA! Te acreditamos ${moneyFmt(REFERRAL_REWARD_MXN)} reales en tu KYVA WALLET (no son créditos: no vencen).` });
  await notifyUser(ctx, db, clientId, "referral", `Completaste tu primera contratación en KYVA: te acreditamos ${moneyFmt(REFERRAL_REWARD_MXN)} reales en tu KYVA WALLET por haber llegado con invitación. ¡Gracias por confiar en KYVA!`, "wallet", { kind: "referral", subject: "KYVA WALLET: tu recompensa de referido", bodyText: `Completaste tu primera contratación en KYVA: te acreditamos ${moneyFmt(REFERRAL_REWARD_MXN)} reales en tu KYVA WALLET por haber llegado con invitación. ¡Gracias por confiar en KYVA!` });
}

/** Generates the account's shareable referral code on first use. */
async function ensureReferralCode(db: Db, userId: number): Promise<string> {
  const rows = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  const u = rows[0];
  if (!u) return "";
  if (u.referralCode) return u.referralCode;
  const code = `KYVA-${randomToken(3).toUpperCase()}`;
  await db.update(schema.users).set({ referralCode: code }).where(eq(schema.users.id, userId));
  return code;
}

// ---------- Saved searches: matching + alerts ----------

type SavedSearchRow = typeof schema.savedSearches.$inferSelect;

function savedSearchMatchesRequest(s: SavedSearchRow, r: typeof schema.requests.$inferSelect): boolean {
  if (s.category && r.category !== s.category) return false;
  if (s.location && !textMatches(r.location, s.location) && !textMatches(s.location, r.location)) return false;
  if (s.query && !textMatches(`${r.title} ${r.description} ${r.specialty}`, s.query)) return false;
  return true;
}

function savedSearchMatchesProfile(s: SavedSearchRow, p: ProfileRow): boolean {
  if (s.category && p.category !== s.category) return false;
  if (s.location && !textMatches(p.location, s.location) && !textMatches(s.location, p.location)) return false;
  if (s.query && !textMatches(`${p.headline} ${p.specialties} ${p.businessName}`, s.query)) return false;
  return true;
}

/** Notifies every user whose saved demand search matches a new request. */
async function notifyDemandSearches(db: Db, request: typeof schema.requests.$inferSelect, ctx?: Ctx | null): Promise<void> {
  const searches = await db.select().from(schema.savedSearches).where(eq(schema.savedSearches.kind, "demand"));
  const notified = new Set<number>();
  for (const s of searches) {
    if (s.userId === request.clientId || notified.has(s.userId)) continue;
    if (await isSuspended(db, s.userId)) continue;
    if (savedSearchMatchesRequest(s, request)) {
      notified.add(s.userId);
      await notifyUser(ctx, db, s.userId, "search_alert", `Alerta de demanda: nueva solicitud que coincide con tu búsqueda guardada — “${request.title}” (${request.category}${request.location ? `, ${request.location}` : ""}).`, `request:${request.id}`, { kind: "search_alert", subject: "Alerta de búsqueda en KYVA", bodyText: `Alerta de demanda: nueva solicitud que coincide con tu búsqueda guardada — “${request.title}” (${request.category}${request.location ? `, ${request.location}` : ""}).` });
    }
  }
}

// ---------- Skill tests: question bank (answers never leave the server) ----------
// Five questions per marketplace category, written to check real
// working knowledge of the trade. The client receives the questions
// and options only; grading compares against `correct` here.

interface SkillQuestion {
  q: string;
  options: string[];
  correct: number;
}

const SKILL_TEST_BANK: Record<string, SkillQuestion[]> = {
  "Legal": [
    { q: "En México, ¿qué documento protege a un prestador de servicios si el cliente no paga?", options: ["Un recibo simple", "Un contrato de prestación de servicios firmado por ambas partes", "Un mensaje de WhatsApp", "Una factura sin firma"], correct: 1 },
    { q: "¿Qué es la prescripción de una acción legal?", options: ["El plazo máximo para ejercer un derecho ante un juez", "Una receta médica legal", "El registro de una marca", "La firma de un notario"], correct: 0 },
    { q: "Un cliente quiere demandar por incumplimiento de contrato. ¿Cuál es el primer paso profesional recomendado?", options: ["Publicar el caso en redes sociales", "Revisar el contrato, reunir evidencia y agotar la vía de conciliación o requerimiento formal", "Presentar la demanda sin revisar documentos", "Cobrar sin analizar el caso"], correct: 1 },
    { q: "¿Qué autoridad expide la cédula profesional en México?", options: ["El SAT", "La Secretaría de Educación Pública, a través de la Dirección General de Profesiones", "El IMSS", "El gobierno municipal"], correct: 1 },
    { q: "¿Cuál es la diferencia clave entre un contrato civil y uno mercantil?", options: ["El mercantil no necesita firma", "La naturaleza de las partes y del acto: el mercantil regula actos de comercio y comerciantes", "El civil siempre es verbal", "No hay ninguna diferencia"], correct: 1 },
  ],
  "Salud y psicología": [
    { q: "Un paciente expresa ideación suicida activa durante la sesión. ¿Qué debe hacer el profesional?", options: ["Ignorarlo para no alarmar", "Evaluar el riesgo, activar el plan de seguridad y canalizar a servicios de emergencia si hay riesgo inminente", "Terminar la terapia de inmediato", "Compartirlo con la familia sin consentimiento siempre"], correct: 1 },
    { q: "¿Qué protege el secreto profesional en psicología?", options: ["Solo el nombre del paciente", "Toda la información compartida en sesión, salvo excepciones legales como riesgo grave para el paciente o terceros", "Nada, todo puede compartirse", "Solo las notas escritas"], correct: 1 },
    { q: "¿Cuál es la primera fase de una primera sesión terapéutica bien conducida?", options: ["Aplicar una técnica avanzada", "Encuadre: explicar el proceso, límites, confidencialidad y objetivos", "Diagnosticar en cinco minutos", "Cobrar y despedir"], correct: 1 },
    { q: "¿Qué instrumento se usa comúnmente para tamizar síntomas de depresión?", options: ["El PHQ-9", "El termómetro clínico", "El test de Rorschach exclusivamente", "La escala de Glasgow"], correct: 0 },
    { q: "¿Cuándo debe un psicólogo canalizar a un paciente con otro profesional?", options: ["Nunca", "Cuando el caso rebasa su competencia, formación o el paciente requiere atención especializada o médica", "Cuando el paciente paga poco", "Solo si el paciente lo pide dos veces"], correct: 1 },
  ],
  "Diseño": [
    { q: "¿Qué formato es el adecuado para entregar un logotipo que se imprimirá en gran formato?", options: ["JPG a 72 dpi", "Vectorial (AI, EPS o SVG) en CMYK", "PNG con fondo", "GIF animado"], correct: 1 },
    { q: "¿Qué es la jerarquía visual en una composición?", options: ["El orden de capas en Photoshop", "La organización de elementos para guiar la mirada según su importancia", "Usar muchos colores", "El tamaño del archivo"], correct: 1 },
    { q: "¿Para qué sirve el espacio en blanco (espacio negativo) en diseño?", options: ["Es un error de maquetación", "Da respiro visual, agrupa elementos y mejora la legibilidad", "Para ahorrar tinta solamente", "Para rellenar huecos sin pensar"], correct: 1 },
    { q: "Un cliente pide el archivo editable de un diseño. ¿Qué es lo profesional?", options: ["Negarse siempre", "Acordarlo desde la cotización: los archivos fuente se entregan si el paquete o el extra contratado los incluye", "Entregarlo gratis siempre sin acuerdo", "Borrar los archivos"], correct: 1 },
    { q: "¿Qué resolución mínima se recomienda para una imagen impresa de calidad?", options: ["72 dpi", "150 dpi", "300 dpi", "96 dpi"], correct: 2 },
  ],
  "Tecnología": [
    { q: "¿Qué hace HTTPS que no hace HTTP?", options: ["Carga más rápido siempre", "Cifra la comunicación entre el navegador y el servidor", "Elimina la necesidad de contraseñas", "Bloquea los virus"], correct: 1 },
    { q: "Un sitio tarda mucho en cargar. ¿Cuál es una primera causa probable a revisar?", options: ["El color del logotipo", "Imágenes sin optimizar y scripts pesados que bloquean la carga", "El nombre de dominio", "La hora del día"], correct: 1 },
    { q: "¿Qué es una copia de seguridad (backup) bien implementada?", options: ["Guardar todo en la misma computadora", "Copias periódicas, verificadas y al menos una fuera del equipo principal", "Un pantallazo de los archivos", "Confiar en que nunca fallará"], correct: 1 },
    { q: "¿Qué significa que una página sea 'responsive'?", options: ["Que responde correos", "Que se adapta correctamente a pantallas de distintos tamaños", "Que carga en menos de un segundo", "Que tiene chat en vivo"], correct: 1 },
    { q: "Antes de entregar un desarrollo a un cliente, ¿qué práctica es indispensable?", options: ["No probar nada para entregar rápido", "Pruebas en los flujos principales, revisión en móvil y escritorio y entrega de accesos documentados", "Borrar el código fuente", "Cambiar las contraseñas sin avisar"], correct: 1 },
  ],
  "Hogar y construcción": [
    { q: "Antes de demoler un muro interior, ¿qué debe verificarse primero?", options: ["El color de la pintura", "Si es muro de carga y dónde pasan instalaciones eléctricas e hidráulicas", "La opinión de los vecinos", "Nada, se demuele directo"], correct: 1 },
    { q: "¿Qué documento define alcances, materiales y tiempos de una remodelación?", options: ["Un presupuesto verbal", "El contrato o presupuesto firmado con catálogo de conceptos", "Una foto del lugar", "El recibo de la tienda"], correct: 1 },
    { q: "¿Por qué se deja una junta de dilatación en pisos de gran formato?", options: ["Por estética solamente", "Para absorber movimientos por cambios de temperatura y evitar fisuras", "Para gastar menos pegamento", "No es necesaria nunca"], correct: 1 },
    { q: "En una instalación de gas, ¿qué prueba se realiza antes de darla por terminada?", options: ["Ninguna", "Prueba de hermeticidad para detectar fugas", "Encender todos los aparatos a la vez", "Pintar la tubería"], correct: 1 },
    { q: "¿Qué es un anticipo razonable y profesional al iniciar una obra?", options: ["El 100% antes de empezar", "Un porcentaje acordado por contrato (comúnmente 30–50%) contra firma y calendario de pagos por avance", "Nada, trabajar gratis hasta el final siempre", "Lo que el cliente quiera sin contrato"], correct: 1 },
  ],
  "Oficios técnicos": [
    { q: "Antes de intervenir una instalación eléctrica, ¿cuál es la medida de seguridad básica?", options: ["Trabajar con las manos mojadas", "Cortar la energía desde el interruptor general y verificar ausencia de tensión", "Usar guantes de tela", "Avisar a los vecinos"], correct: 1 },
    { q: "Una fuga de agua aparece tras la reparación. ¿Qué hace un técnico profesional?", options: ["Desaparecer", "Atender la garantía del trabajo, revisar la causa y corregirla", "Cobrar otra visita completa sin revisar", "Culpar al cliente sin diagnóstico"], correct: 1 },
    { q: "¿Qué calibre de cable corresponde típicamente a un circuito de contactos en vivienda (México, 127 V)?", options: ["Calibre 22", "Calibre 12 AWG para contactos de uso general", "Calibre 18", "Cualquiera funciona igual"], correct: 1 },
    { q: "¿Para qué sirve una válvula check en una instalación hidráulica?", options: ["Para decorar la tubería", "Para impedir el retorno del agua en sentido contrario", "Para aumentar la presión", "Para filtrar la arena"], correct: 1 },
    { q: "¿Qué debe incluir un diagnóstico profesional antes de cotizar una reparación?", options: ["Solo el precio final", "La causa probable, las piezas o trabajos necesarios, el costo y el tiempo estimado", "Una promesa sin revisar el equipo", "El cobro por adelantado total"], correct: 1 },
  ],
  "Finanzas y contabilidad": [
    { q: "¿Qué es el CFDI en México?", options: ["Un tipo de crédito bancario", "El Comprobante Fiscal Digital por Internet: la factura electrónica válida ante el SAT", "Un estado de cuenta", "Un contrato laboral"], correct: 1 },
    { q: "Un cliente freelance no sabe si debe darse de alta. ¿Qué es lo correcto?", options: ["Decirle que nunca se dé de alta", "Explicarle que al percibir ingresos por honorarios debe registrarse ante el SAT y emitir CFDI por sus servicios", "Cobrarle sin factura siempre", "Ignorar el tema fiscal"], correct: 1 },
    { q: "¿Qué régimen fiscal mexicano está pensado para pequeños contribuyentes con ingresos limitados?", options: ["RESICO (Régimen Simplificado de Confianza)", "Régimen general de ley solamente", "El régimen de dividendos", "Ninguno"], correct: 0 },
    { q: "¿Qué documento respalda contablemente el pago de una nómina?", options: ["Un mensaje de texto", "El CFDI de nómina timbrado", "Una captura de pantalla", "El contrato verbal"], correct: 1 },
    { q: "¿Con qué periodicidad se presenta la declaración de impuestos de una persona física con actividad empresarial en México?", options: ["Cada cinco años", "Pagos provisionales mensuales y declaración anual", "Solo cuando el SAT llama", "Nunca"], correct: 1 },
  ],
  "Marketing": [
    { q: "¿Qué mide la tasa de conversión de una campaña?", options: ["Los clics totales", "El porcentaje de usuarios que realizan la acción buscada frente al total alcanzado", "El número de seguidores", "El gasto diario"], correct: 1 },
    { q: "Antes de pautar, ¿qué debe definirse primero?", options: ["El color del anuncio", "El objetivo de la campaña, el público y el presupuesto con su métrica de éxito", "La hora de publicación solamente", "Nada, pautar y ver qué pasa"], correct: 1 },
    { q: "¿Qué es el pixel de seguimiento en una campaña digital?", options: ["Un tipo de imagen", "Un código que registra acciones de los visitantes para medir y optimizar anuncios", "Un filtro de fotos", "Un formato de video"], correct: 1 },
    { q: "Un cliente quiere resultados orgánicos y pagados. ¿Cuál es la diferencia esencial?", options: ["No hay diferencia", "El orgánico se construye con contenido y posicionamiento en el tiempo; el pagado compra visibilidad inmediata mientras dura la inversión", "El pagado es gratis", "El orgánico siempre es más rápido"], correct: 1 },
    { q: "¿Qué práctica viola las políticas publicitarias de las plataformas?", options: ["Segmentar por ciudad", "Prometer resultados garantizados engañosos o usar datos personales sensibles para discriminar", "Usar imágenes de calidad", "Probar dos versiones del anuncio"], correct: 1 },
  ],
  "Fotografía y video": [
    { q: "¿Qué controla la apertura (f/) en una cámara?", options: ["El color de la foto", "La cantidad de luz que entra y la profundidad de campo", "La velocidad de la tarjeta", "El zoom digital"], correct: 1 },
    { q: "Para un evento con poca luz y sujetos en movimiento, ¿qué ajuste ayuda más?", options: ["ISO muy bajo siempre", "Subir el ISO y usar una velocidad de obturación suficientemente rápida, aceptando algo de ruido", "Usar solo el flash del celular", "Cerrar la apertura al máximo"], correct: 1 },
    { q: "¿Qué ventaja tiene fotografiar en RAW frente a JPG?", options: ["Archivos más pequeños", "Mayor información capturada para edición de exposición y color", "Se ve mejor sin editar siempre", "No necesita respaldo"], correct: 1 },
    { q: "¿Qué debe acordarse antes de una sesión contratada?", options: ["Nada, improvisar todo", "Fecha, duración, número de fotos finales, tiempos de entrega, derechos de uso y anticipo", "Solo el precio por mensaje", "El vestuario del fotógrafo"], correct: 1 },
    { q: "En video, ¿qué es la regla de los 180 grados?", options: ["Girar la cámara en cada toma", "Mantener el eje de acción para que la dirección de miradas y movimientos sea coherente entre tomas", "Grabar todo en cámara lenta", "Usar solo planos cerrados"], correct: 1 },
  ],
  "Educación": [
    { q: "Un alumno no comprende un tema tras explicarlo dos veces. ¿Qué hace un buen docente?", options: ["Repetir lo mismo más fuerte", "Diagnosticar qué parte no se entiende y cambiar la estrategia: ejemplos, analogías o práctica guiada", "Saltar el tema", "Bajarle la calificación"], correct: 1 },
    { q: "¿Qué es la evaluación formativa?", options: ["El examen final", "La valoración continua durante el aprendizaje para ajustar la enseñanza antes de la evaluación final", "La boleta de calificaciones", "Una sanción"], correct: 1 },
    { q: "¿Cuál es una buena forma de abrir una clase o tutoría?", options: ["Empezar sin contexto", "Activar conocimientos previos y presentar el objetivo de la sesión", "Aplicar un examen sorpresa siempre", "Leer el libro en voz alta toda la sesión"], correct: 1 },
    { q: "¿Qué debe incluir un plan de regularización para un alumno?", options: ["Solo más tarea", "Diagnóstico, metas por sesión, materiales, práctica y forma de medir el avance", "Promesas de calificación garantizada", "Más horas sin estructura"], correct: 1 },
    { q: "¿Cómo se trata la información de un menor en tutorías?", options: ["Se comparte libremente", "Con confidencialidad y comunicación responsable con sus padres o tutores", "Se publica en redes", "No importa"], correct: 1 },
  ],
  "Eventos": [
    { q: "¿Qué es un cronograma (run sheet) de evento?", options: ["La lista de invitados", "El documento minuto a minuto con actividades, responsables y tiempos del día del evento", "El menú de alimentos", "El contrato del salón"], correct: 1 },
    { q: "¿Qué porcentaje de imprevisto se recomienda contemplar en un presupuesto de evento?", options: ["0%", "Entre 10% y 15% para gastos no previstos", "50%", "No se presupuesta"], correct: 1 },
    { q: "Tres días antes del evento, ¿qué confirmación es crítica?", options: ["El color de las servilletas solamente", "Confirmar con cada proveedor: horarios de montaje, accesos, contactos y plan de contingencia", "Ninguna, todo saldrá bien", "Cambiar la fecha"], correct: 1 },
    { q: "¿Qué regula el contrato con un salón de eventos?", options: ["Solo el precio", "Fecha, horario, aforo, servicios incluidos, política de cancelación y responsabilidades", "La música del evento", "El vestuario de los invitados"], correct: 1 },
    { q: "Llueve el día de un evento al aire libre. Un organizador profesional…", options: ["Cancela sin avisar", "Activa el plan B previamente acordado (carpa, sede alterna, ajuste de montaje) y comunica a tiempo", "Espera a que escampe sin plan", "Culpa al cliente"], correct: 1 },
  ],
  "Limpieza": [
    { q: "¿Por qué no deben mezclarse cloro y amoniaco (o limpiadores ácidos)?", options: ["Porque pierden efecto solamente", "Porque generan gases tóxicos peligrosos para la salud", "Porque manchan el piso", "No pasa nada"], correct: 1 },
    { q: "¿Cuál es el orden correcto de una limpieza profunda de una vivienda?", options: ["Trapear primero y sacudir después", "De arriba hacia abajo y de adentro hacia afuera: polvo y superficies altas primero, pisos al final", "Empezar por los pisos siempre", "El orden no importa"], correct: 1 },
    { q: "¿Qué debe definirse antes de contratar un servicio de limpieza recurrente?", options: ["Solo el precio", "Alcance por visita, frecuencia, productos incluidos o a cargo del cliente, acceso y garantía del servicio", "El horario exacto sin acuerdo", "Nada"], correct: 1 },
    { q: "Para limpiar una pantalla o superficie delicada, ¿qué es lo adecuado?", options: ["Estropajo metálico", "Paños de microfibra y el producto recomendado por el fabricante", "Cloro directo", "Lija fina"], correct: 1 },
    { q: "Un objeto se daña durante el servicio. ¿Qué hace un proveedor profesional?", options: ["Ocultarlo", "Informarlo de inmediato al cliente y acordar la solución según lo pactado", "Negarlo siempre", "Irse sin decir nada"], correct: 1 },
  ],
  "Transporte": [
    { q: "Antes de una mudanza, ¿qué información define correctamente la cotización?", options: ["Solo la distancia", "Volumen e inventario, pisos y accesos en origen y destino, distancia y servicios extra (empaque, maniobras)", "El clima", "El modelo del camión solamente"], correct: 1 },
    { q: "¿Qué documento protege la mercancía durante un flete?", options: ["Una foto del camión", "La carta porte / documento de embarque con inventario y condiciones", "Un mensaje de voz", "El recibo de gasolina"], correct: 1 },
    { q: "¿Qué revisión básica debe hacerse al vehículo antes de un servicio largo?", options: ["Solo lavarlo", "Niveles, llantas, frenos, luces y documentación vigente", "Ninguna", "Revisar la radio"], correct: 1 },
    { q: "Un cliente pide transportar mercancía frágil de alto valor. ¿Qué se recomienda?", options: ["Llevarla sin declarar", "Embalaje reforzado, inventario firmado y declarar el valor para la cobertura correspondiente", "Cobrar lo mismo sin cuidados", "Rechazar sin explicación siempre"], correct: 1 },
    { q: "¿Qué hace un transportista profesional ante un retraso importante?", options: ["Apagar el teléfono", "Comunicarlo al cliente cuanto antes con la nueva hora estimada y la causa", "Llegar cuando sea sin avisar", "Cancelar el servicio en silencio"], correct: 1 },
  ],
  "Consultoría": [
    { q: "¿Cuál es el primer paso serio de una consultoría de negocio?", options: ["Vender la solución más cara", "Un diagnóstico con datos: situación actual, problemas y causas antes de proponer", "Cambiar todo el personal", "Diseñar un logotipo"], correct: 1 },
    { q: "¿Qué es un indicador clave de desempeño (KPI)?", options: ["Una opinión del dueño", "Una métrica medible ligada a un objetivo del negocio, con línea base y meta", "Un organigrama", "Un eslogan"], correct: 1 },
    { q: "¿Qué debe contener una propuesta de consultoría profesional?", options: ["Solo el precio", "Alcance, entregables, metodología, tiempos, inversión y criterios de éxito", "Promesas sin sustento", "La biografía del consultor solamente"], correct: 1 },
    { q: "El cliente pide garantizar resultados de ventas. Un consultor ético…", options: ["Lo garantiza todo por escrito", "Explica qué depende de su trabajo y qué de factores externos, y acuerda metas e indicadores verificables", "Cobra el doble por la garantía", "No responde"], correct: 1 },
    { q: "¿Para qué sirve un análisis FODA?", options: ["Para hacer el logotipo", "Para identificar fortalezas, oportunidades, debilidades y amenazas y decidir con esa foto completa", "Para calcular impuestos", "Para contratar personal"], correct: 1 },
  ],
  "Belleza y bienestar": [
    { q: "Antes de aplicar un tinte por primera vez a una clienta, ¿qué prueba es recomendable?", options: ["Ninguna", "Prueba de sensibilidad/alergia en una pequeña zona según el fabricante", "Probar en todo el cabello directo", "Preguntar en redes sociales"], correct: 1 },
    { q: "¿Qué práctica de higiene es básica entre cada servicio?", options: ["Usar las mismas herramientas todo el día", "Desinfectar o esterilizar herramientas y cambiar consumibles por cliente", "Solo lavarse las manos al final", "Compartir toallas sin lavar"], correct: 1 },
    { q: "Una clienta llega con una reacción alérgica previa a un producto. ¿Qué procede?", options: ["Aplicarlo igual", "No aplicar ese producto, registrar la información y sugerir alternativas seguras o valoración médica", "Cobrar y aplicar menos cantidad", "Ignorar el antecedente"], correct: 1 },
    { q: "¿Qué define un buen acuerdo de cita y cancelación?", options: ["No tener reglas", "Horario, anticipo si aplica, tolerancia y política de reprogramación comunicados desde la reserva", "Cancelar sin avisar", "Cobrar todo por adelantado sin política"], correct: 1 },
    { q: "¿Qué es la ficha técnica de una clienta de coloración?", options: ["Su foto de perfil", "El registro de fórmulas, tiempos y resultados de cada servicio para repetir o ajustar con precisión", "La lista de precios", "Su dirección"], correct: 1 },
  ],
};

const SKILL_TEST_PASS_SCORE = 80; // 4 of 5 correct

/** Notifies every client whose saved supply search matches a profile. */
async function notifySupplySearches(db: Db, profile: ProfileRow, ctx?: Ctx | null): Promise<void> {
  const searches = await db.select().from(schema.savedSearches).where(eq(schema.savedSearches.kind, "supply"));
  const notified = new Set<number>();
  for (const s of searches) {
    if (s.userId === profile.userId || notified.has(s.userId)) continue;
    if (savedSearchMatchesProfile(s, profile)) {
      notified.add(s.userId);
      await notifyUser(ctx, db, s.userId, "search_alert", `Alerta: hay un profesional nuevo para tu búsqueda guardada — ${profile.businessName || profile.headline} (${profile.category}${profile.location ? `, ${profile.location}` : ""}).`, `professional:${profile.id}`, { kind: "search_alert", subject: "Alerta de búsqueda en KYVA", bodyText: `Alerta: hay un profesional nuevo para tu búsqueda guardada — ${profile.businessName || profile.headline} (${profile.category}${profile.location ? `, ${profile.location}` : ""}).` });
    }
  }
}

// ---------- Presence (real activity only) ----------
// Online = last seen in the last 120 s. The heartbeat (45 s) keeps a
// signed-in user online; anything older shows the last-seen time, and
// null means the account was never seen ("Ausente"). The chat header
// used to show a permanent green "En vivo" dot — that was decoration,
// not presence; it now reads this.
const PRESENCE_ONLINE_MS = 120_000;

function presenceOf(u: { lastSeenAt: Date | null }): { online: boolean; lastSeenAt: string | null } {
  const last = u.lastSeenAt ? u.lastSeenAt.getTime() : 0;
  return {
    online: last > 0 && Date.now() - last <= PRESENCE_ONLINE_MS,
    lastSeenAt: u.lastSeenAt ? u.lastSeenAt.toISOString() : null,
  };
}

// ---------- Smart recommendations ("Te puede interesar") ----------
// When a contract completes, the client gets OTHER professionals in the
// same category as that contract: same topic, different advisor. AT
// MOST 3 rows per contract, counting rows in ANY status (a dismissed
// pair counts against the cap: dismissing must never resurrect new
// ones). The client is notified once per professional (kind
// "recommendation", link to the profile) — only on creation at
// completion; the lazy backfill never notifies.
async function maybeCreateRecommendations(db: Db, contract: typeof schema.contracts.$inferSelect, opts?: { notify?: boolean; ctx?: Ctx | null }): Promise<void> {
  const clientId = contract.clientId;
  const proId = contract.professionalId;
  // The contract's category: its service's profile category first,
  // the professional's own profile category as fallback.
  let category = "";
  if (contract.serviceId) {
    const svc = (await db.select().from(schema.services).where(eq(schema.services.id, contract.serviceId)).limit(1))[0];
    if (svc) {
      const prof = (await db.select().from(schema.profiles).where(eq(schema.profiles.id, svc.profileId)).limit(1))[0];
      category = prof?.category ?? "";
    }
  }
  if (!category) {
    const prof = (await db.select().from(schema.profiles).where(eq(schema.profiles.userId, proId)).limit(1))[0];
    category = prof?.category ?? "";
  }
  if (!category) return;
  // Other ACTIVE professionals in the same category, excluding the one
  // just hired and anyone the client already has a contract with
  // (a recommendation must be someone NEW to the client).
  const candidates = await db.select().from(schema.profiles).where(eq(schema.profiles.category, category));
  const clientContracts = await db.select().from(schema.contracts).where(eq(schema.contracts.clientId, clientId));
  const knownProIds = new Set(clientContracts.map((c) => c.professionalId));
  const existing = await db.select().from(schema.recommendations).where(eq(schema.recommendations.userId, clientId));
  const existingPairs = new Set(existing.map((r) => `${r.professionalId}:${r.contractId ?? 0}`));
  const existingLive = new Set(existing.filter((r) => r.status === "new").map((r) => r.professionalId));
  // HARD cap per contract (QA G-1): the old `created >= 3` cap was per
  // INVOCATION, so every backfill created 3 more. Rows this contract
  // already produced — live or dismissed — count, and at 3 we stop.
  const existingForContract = existing.filter((r) => r.contractId === contract.id).length;
  if (existingForContract >= 3) return;
  const users = await db.select().from(schema.users).where(inArray(schema.users.id, candidates.map((p) => p.userId)));
  const activeIds = new Set(users.filter((u) => u.status === "active").map((u) => u.id));
  let created = 0;
  for (const p of candidates) {
    if (existingForContract + created >= 3) break;
    if (p.userId === proId || knownProIds.has(p.userId)) continue;
    if (!activeIds.has(p.userId)) continue;
    if (existingLive.has(p.userId)) continue;
    if (existingPairs.has(`${p.userId}:${contract.id}`)) continue;
    await db.insert(schema.recommendations).values({
      userId: clientId, professionalId: p.userId, category, contractId: contract.id, status: "new",
    });
    created++;
    if (opts?.notify === false) continue;
    const owner = users.find((u) => u.id === p.userId);
    await notifyUser(opts?.ctx ?? null, db, clientId, "recommendation", `Te puede interesar esto: ${p.businessName || owner?.name || "Un profesional"} (${category}) — otro asesor del mismo tema de tu contratación “${contract.title}”.`, `professional:${p.id}`, { kind: "recommendation", subject: "Te puede interesar en KYVA", bodyText: `Te puede interesar esto: ${p.businessName || owner?.name || "Un profesional"} (${category}) — otro asesor del mismo tema de tu contratación “${contract.title}”.` });
  }
}

// Lazy backfill: clients whose contracts completed BEFORE
// recommendations existed still deserve them. Runs inside
// listRecommendations; reuses the same pair/dismissal rules, so it can
// never duplicate or resurrect a dismissed row — and it NEVER notifies:
// the "Te puede interesar esto" push belongs to the completion moment
// only (QA G-1: the backfill used to spam one notification per batch).
async function backfillRecommendations(db: Db, userId: number): Promise<void> {
  const completed = await db
    .select()
    .from(schema.contracts)
    .where(and(eq(schema.contracts.clientId, userId), eq(schema.contracts.status, "completed")))
    .orderBy(desc(schema.contracts.id))
    .limit(10);
  for (const c of completed) await maybeCreateRecommendations(db, c, { notify: false });
}

// ---------- Social sign-in (Google OAuth 2.0 / OpenID Connect) ----------
// The full authorization-code flow is implemented in code: KYVA ADMIN
// stores the owner's Google Cloud OAuth client (id + secret) in
// app_settings, `googleAuthStart` builds Google's consent URL with a
// one-time CSRF state, and `googleAuthCallback` exchanges the code with
// Google, reads the verified Google identity and signs the person in
// (creating their KYVA account on first use). Only Google can issue the
// client credentials, so until the owner pastes them in KYVA ADMIN the
// provider reports itself honestly as not configured — KYVA never fakes
// a Google account picker or a Google identity.

async function getSetting(db: Db, key: string): Promise<string> {
  const rows = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, key)).limit(1);
  return rows[0]?.value ?? "";
}

async function setSetting(db: Db, key: string, value: string) {
  const now = new Date();
  const existing = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, key)).limit(1);
  if (existing.length > 0) {
    await db.update(schema.appSettings).set({ value, updatedAt: now }).where(eq(schema.appSettings.key, key));
  } else {
    await db.insert(schema.appSettings).values({ key, value, updatedAt: now });
  }
}

async function googleClient(db: Db): Promise<{ clientId: string; clientSecret: string; configured: boolean }> {
  const clientId = await getSetting(db, "google_client_id");
  const clientSecret = await getSetting(db, "google_client_secret");
  return { clientId, clientSecret, configured: clientId !== "" && clientSecret !== "" };
}

function randomToken(bytesLen: number): string {
  const bytes = new Uint8Array(bytesLen);
  try {
    crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- Refund flow (Dilan decides from the super admin) ----------
// A refund is NEVER auto-resolved and NEVER moves money on request:
// the request opens a ledger row (status pending), emails Dilan with
// the FULL case via the form-email system (kyvaagency@gmail.com +
// CEO copy, retryable from KYVA ADMIN), and notifies both parties
// that it is pending — with no promise before the decision.
function refundableAmount(pay: { amount: number; referralDiscountMxn?: number | null }): number {
  // What an approved refund actually returns: the payment minus the
  // KYVA-funded referral discount the client never paid. Refunding
  // the full amount would hand the client $100 of KYVA's own money.
  return Math.max(0, pay.amount - (pay.referralDiscountMxn ?? 0));
}

/** If the refunded contract was the client's ONLY completed hire,
 * the referral reward ($100 to each side) was unearned: reverse it
 * from both wallets and reopen the referral so the next completed
 * hire can earn it again. Wallet balances may go negative here,
 * same as the booking-cancel fee by design. */
async function maybeReverseReferralReward(db: Db, clientId: number, ctx?: Ctx | null): Promise<void> {
  const r = (await db.select().from(schema.referrals).where(eq(schema.referrals.referredId, clientId)).limit(1))[0];
  if (!r || r.status !== "rewarded") return;
  const remaining = await db
    .select({ id: schema.contracts.id })
    .from(schema.contracts)
    .where(and(eq(schema.contracts.clientId, clientId), eq(schema.contracts.status, "completed")))
    .limit(1);
  if (remaining.length > 0) return;
  await db.update(schema.referrals).set({ status: "invited", rewardMxn: 0, rewardedAt: null }).where(eq(schema.referrals.id, r.id));
  await creditWallet(db, r.referrerId, -REFERRAL_REWARD_MXN);
  await creditWallet(db, clientId, -REFERRAL_REWARD_MXN);
  await notifyUser(ctx, db, r.referrerId, "referral", `La primera contratación de tu invitado fue reembolsada, así que la recompensa de referido de ${moneyFmt(REFERRAL_REWARD_MXN)} se retiró de tu KYVA WALLET. Si tu invitado completa otra contratación, la recompensa se acredita de nuevo.`, "wallet", { kind: "referral", subject: "KYVA WALLET: tu recompensa de referido", bodyText: `La primera contratación de tu invitado fue reembolsada, así que la recompensa de referido de ${moneyFmt(REFERRAL_REWARD_MXN)} se retiró de tu KYVA WALLET. Si tu invitado completa otra contratación, la recompensa se acredita de nuevo.` });
  await notifyUser(ctx, db, clientId, "referral", `Tu contratación reembolsada era tu primera contratación completada, así que la recompensa de referido de ${moneyFmt(REFERRAL_REWARD_MXN)} se retiró de tu KYVA WALLET. Cuando completes otra contratación, la recompensa se acredita de nuevo.`, "wallet", { kind: "referral", subject: "KYVA WALLET: tu recompensa de referido", bodyText: `Tu contratación reembolsada era tu primera contratación completada, así que la recompensa de referido de ${moneyFmt(REFERRAL_REWARD_MXN)} se retiró de tu KYVA WALLET. Cuando completes otra contratación, la recompensa se acredita de nuevo.` });
}

/** Opens the refund request: ledger row + full email to Dilan + pending
 * notices to both parties. Returns the refund_requests row id. */
async function openRefundRequest(
  ctx: Ctx,
  db: Db,
  contract: ContractRow,
  requestedById: number,
  reason: string,
  evidence: string,
): Promise<number> {
  // Idempotent: a pending request already exists for this contract
  // (e.g. a dispute resolved into a refund after the client already
  // asked) — reuse it instead of double-emailing Dilan.
  const existing = await db
    .select({ id: schema.refundRequests.id })
    .from(schema.refundRequests)
    .where(and(eq(schema.refundRequests.contractId, contract.id), eq(schema.refundRequests.status, "pending")))
    .orderBy(desc(schema.refundRequests.id))
    .limit(1);
  if (existing[0]) return existing[0].id;
  const [row] = await db
    .insert(schema.refundRequests)
    .values({ contractId: contract.id, requestedBy: requestedById, reason, evidence, status: "pending" })
    .returning({ id: schema.refundRequests.id });
  const reqId = row?.id ?? 0;
  const [client, pro] = await Promise.all([
    db.select().from(schema.users).where(eq(schema.users.id, contract.clientId)).limit(1),
    db.select().from(schema.users).where(eq(schema.users.id, contract.professionalId)).limit(1),
  ]);
  const pay = (
    await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.contractId, contract.id))
      .orderBy(desc(schema.payments.id))
      .limit(1)
  )[0];
  const svc = contract.serviceId
    ? (await db.select().from(schema.services).where(eq(schema.services.id, contract.serviceId)).limit(1))[0]
    : undefined;
  const { commission, proNet } = splitServicePayment(contract.amount);
  const paid = pay ? pay.amount : contract.amount;
  const refundable = pay ? refundableAmount(pay) : contract.amount;
  const discount = pay?.referralDiscountMxn ?? 0;
  const requester = requestedById === contract.clientId ? "el cliente" : "el profesional";
  const lines = [
    "Solicitud de reembolso en KYVA AGENCY — pendiente de tu decisión, súper admin.",
    "",
    "QUIÉN LO PIDE",
    `  Lo pide ${requester}: ${(requestedById === contract.clientId ? client[0] : pro[0])?.name ?? "—"} (${(requestedById === contract.clientId ? client[0] : pro[0])?.email ?? "—"})`,
    "",
    "CONTRATO",
    `  Título: ${contract.title}`,
    `  Servicio: ${svc?.title ?? "—"} (id ${contract.serviceId ?? "—"})`,
    `  Creado: ${contract.createdAt ? new Date(contract.createdAt).toISOString() : "—"}`,
    `  Entregado: ${contract.deliveredAt ? new Date(contract.deliveredAt).toISOString() : "aún no entregado"}`,
    `  Estado actual: ${contract.status} (escrow: ${contract.escrowStatus ?? "—"}, modo de pago: ${contract.paymentMode ?? "—"})`,
    "",
    "DINERO",
    `  Monto total del contrato: ${moneyFmt(contract.amount)}`,
    `  Comisión de KYVA (5%): ${moneyFmt(commission)}`,
    `  Neto del profesional (95%): ${moneyFmt(proNet)}`,
    `  Cobrado al cliente: ${moneyFmt(paid)}`,
    discount > 0 ? `  Descuento de referido aplicado (lo cubre KYVA, el cliente no lo pagó): ${moneyFmt(discount)}` : "",
    `  Reembolsable si aplica (lo que el cliente pagó de verdad): ${moneyFmt(refundable)}`,
    `  Método de pago: ${pay?.method ?? "—"} — comprobante: ${pay?.reference ?? "—"} — estado del pago: ${pay?.status ?? "—"}`,
    "",
    "MOTIVO",
    `  ${reason || "(sin motivo escrito)"}`,
    evidence ? `Evidencia: ${evidence}` : "Evidencia: (sin evidencia)",
    "",
    "CLIENTE",
    `  ${client[0]?.name ?? "—"} — ${client[0]?.email ?? "—"} — tel: ${client[0]?.phone ?? "—"}`,
    "",
    "PROVEEDOR",
    `  ${pro[0]?.name ?? "—"} — ${pro[0]?.email ?? "—"} — tel: ${pro[0]?.phone ?? "—"}`,
    "",
    "ESTADO DEL ESCROW",
    `  ${contract.escrowStatus ?? "—"} — no se mueve nada hasta que decidas en el súper admin (/ddadmin o Admin con rol súper admin).`,
    "",
    `Folio de la solicitud: #${reqId} — contrato #${contract.id}.`,
  ].filter((l) => l !== "");
  await notifyKyvaForm(ctx, db, {
    form: "refund_request",
    sourceId: reqId,
    subject: `[KYVA] Reembolso solicitado en “${contract.title}” — decide el súper admin`,
    bodyText: lines.join("\n"),
    replyTo: client[0]?.email ?? "",
  });
  await notifyUser(ctx, db, contract.clientId, "payment", `Tu solicitud de reembolso de “${contract.title}” quedó en revisión por el súper admin de KYVA. Dilan se pondrá en contacto con el proveedor. Te avisaremos en cuanto se decida; mientras tanto no se mueve dinero.`, `contract:${contract.id}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Tu solicitud de reembolso de “${contract.title}” quedó en revisión por el súper admin de KYVA. Dilan se pondrá en contacto con el proveedor. Te avisaremos en cuanto se decida; mientras tanto no se mueve dinero.` });
  await notifyUser(ctx, db, contract.professionalId, "payment", `El cliente solicitó un reembolso de “${contract.title}”. Quedó en revisión por el súper admin de KYVA: Dilan se pondrá en contacto contigo. Mientras tanto no se mueve dinero y tu liquidación se mantiene.`, `contract:${contract.id}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `El cliente solicitó un reembolso de “${contract.title}”. Quedó en revisión por el súper admin de KYVA: Dilan se pondrá en contacto contigo. Mientras tanto no se mueve dinero y tu liquidación se mantiene.` });
  return reqId;
}

// ---------- KYVA AI MATCH: platform Q&A + contact routing ----------
// The AI answers platform questions from what KYVA really is — never
// invented. Every answer is written from the same constants the money
// flows use (5% commission, $50 memberships, 2% wallet fee, $100
// cancel fee, 48 h escrow, referral amounts, sponsor tiers), so the
// answer can never drift from the rules. When the user needs a human
// (contact intent, or a question no entry covers), the AI says so and
// sends them to Contáctanos instead of guessing.
type PlatformAnswer = { topic: string; title: string; body: string; links: Array<"help" | "contact"> };
type QaEntry = { topic: string; match: string[]; es: { title: string; body: string }; en: { title: string; body: string }; links: Array<"help" | "contact"> };

function platformQaEntries(): QaEntry[] {
const pct = Math.round(PAYMENT_PROVIDER.commissionRate * 100);
const depPct = Math.round(WALLET_DEPOSIT_FEE_RATE * 100);
return [
  {
    topic: "commission",
    match: ["comision", "comisiones", "cuanto cobra kyva", "que cobra kyva", "cuanto cuesta kyva", "costo de kyva", "commission", "how much does kyva charge", "kyva fee", "kyva fees", "what does kyva charge"],
    es: {
      title: "Lo que cobra KYVA",
      body: `KYVA cobra ${pct}% de cada contrato que se completa: el profesional recibe el 95% y KYVA se queda el 5%. Las membresías ($50 MXN al mes) son íntegras para KYVA y los depósitos a KYVA WALLET llevan un cargo del ${depPct}%. No se cobra por publicar, por propuesta ni por contacto: solo se gana cuando el trabajo se completa.`,
    },
    en: {
      title: "What KYVA charges",
      body: `KYVA charges ${pct}% of every completed contract: the professional receives 95% and KYVA keeps 5%. Memberships ($50 MXN a month) go entirely to KYVA, and KYVA WALLET deposits carry a ${depPct}% fee. There is no charge for posting, proposing or contacting: KYVA only earns when the work is completed.`,
    },
    links: ["help"],
  },
  {
    topic: "how_it_works",
    match: ["como funciona", "como funciona kyva", "how does kyva work", "como contratar", "como contrato", "how do i hire", "how to hire", "como pido un servicio", "como busco un profesional", "como se contrata", "que es kyva", "what is kyva"],
    es: {
      title: "Cómo funciona KYVA",
      body: "Busca en Explorar o descríbele a AI MATCH lo que necesitas, abre el perfil del profesional, contrata su servicio y paga con KYVA PAY. Si es una relación nueva, tu pago queda protegido en KYVA ESCROW hasta que apruebes la entrega (o 48 horas después de entregado); si el profesional ya tiene historial verificado, su liquidación queda garantizada desde el pago. Al completar, puedes dejar tu reseña.",
    },
    en: {
      title: "How KYVA works",
      body: "Search in Explore or describe what you need to AI MATCH, open the professional's profile, hire their service and pay with KYVA PAY. On a new relationship your payment is held in KYVA ESCROW until you approve delivery (or 48 hours after delivery); if the professional has a verified track record, their settlement is guaranteed from payment. When complete, you can leave your review.",
    },
    links: ["help"],
  },
  {
    topic: "cedula",
    match: ["cedula", "cédula", "verificado", "verificada", "verificacion", "verified", "license", "professional license", "tiene cedula", "sin cedula"],
    es: {
      title: "Verificación y cédula profesional",
      body: "Un profesional VERIFICADO en KYVA es uno cuya cédula profesional fue comprobada por KYVA ADMIN. Los profesionales sin cédula también pueden publicar y prestar servicios, pero su perfil lo dice claro: contratar a alguien sin cédula verificada es bajo tu responsabilidad. La insignia solo la otorga el admin cuando suben su cédula.",
    },
    en: {
      title: "Verification and professional license",
      body: "A VERIFIED professional on KYVA is one whose professional license (cédula) was checked by KYVA ADMIN. Professionals without a license can still publish and offer services, but their profile says so clearly: hiring someone without a verified license is at your own responsibility. Only the admin grants the badge, once they upload their license.",
    },
    links: ["help"],
  },
  {
    topic: "payments",
    match: ["como pago", "como pagar", "metodos de pago", "formas de pago", "payment methods", "how do i pay", "how to pay", "tarjeta", "spei", "oxxo", "mercado pago", "pagar con"],
    es: {
      title: "Cómo se paga en KYVA",
      body: "Se paga con KYVA PAY: tarjeta, SPEI, OXXO o Mercado Pago. Los pagos por SPEI y OXXO necesitan tu identidad verificada (INE) y un comprobante, y solo se liquidan cuando KYVA confirma que el dinero llegó. Hoy KYVA PAY está en modo de pruebas: no se mueve dinero real.",
    },
    en: {
      title: "How payments work on KYVA",
      body: "You pay with KYVA PAY: card, SPEI bank transfer, OXXO cash or Mercado Pago. SPEI and OXXO payments need your verified identity (INE) and a receipt, and they only settle once KYVA confirms the money arrived. KYVA PAY is in test mode today: no real money moves.",
    },
    links: ["help"],
  },
  {
    topic: "escrow",
    match: ["escrow", "pago protegido", "retencion", "retenido", "cuando le pagan", "cuando cobra el profesional", "when does the professional get paid", "held payment", "dinero retenido"],
    es: {
      title: "KYVA ESCROW: tu pago protegido",
      body: "En relaciones nuevas, el 95% del profesional queda retenido en KYVA ESCROW y se libera cuando apruebas la entrega, o automáticamente 48 horas después de entregado si no respondes. Con historial verificado (cédula comprobada y contratos completados) la liquidación queda garantizada desde el pago. El dinero le llega al profesional sí o sí después de la parte de KYVA.",
    },
    en: {
      title: "KYVA ESCROW: your protected payment",
      body: "On new relationships, the professional's 95% is held in KYVA ESCROW and released when you approve delivery, or automatically 48 hours after delivery if you don't respond. With a verified track record (checked license and completed contracts) the settlement is guaranteed from payment. The money reaches the professional no matter what, after KYVA's share.",
    },
    links: ["help"],
  },
  {
    topic: "refunds",
    match: ["reembolso", "reembolsos", "refund", "devolucion", "devoluciones", "me devuelvan", "quiero mi dinero de vuelta", "money back", "quiero un reembolso", "pedir reembolso"],
    es: {
      title: "Reembolsos: decide el súper admin",
      body: "Pide tu reembolso desde Mis contrataciones, con el motivo. No se resuelve solo: queda pendiente y lo decide Dilan, el CEO, desde el súper admin, después de ponerse en contacto con el proveedor. Si aplica, te devuelven el 100% y se revierten la comisión de KYVA y el neto del profesional; si no aplica, la contratación sigue su curso y no se mueve dinero.",
    },
    en: {
      title: "Refunds: decided by the super admin",
      body: "Request your refund from My contracts, with the reason. It is never auto-resolved: it stays pending and Dilan, the CEO, decides from the super admin after contacting the provider himself. If it applies, you get 100% back and KYVA's commission and the professional's net are reversed; if not, the contract continues and no money moves.",
    },
    links: ["contact", "help"],
  },
  {
    topic: "memberships",
    match: ["membresia", "membresias", "membership", "suscripcion", "suscripciones", "plan", "kyva client", "kyva professional"],
    es: {
      title: "Membresías KYVA: $50 al mes",
      body: "KYVA CLIENT y KYVA PROFESSIONAL cuestan $50 MXN al mes cada una y se pagan completas a KYVA. Activan el plan elegido por 30 días y se cancelan cuando quieras, sin penalización: el mes ya pagado se mantiene hasta su fin.",
    },
    en: {
      title: "KYVA memberships: $50 a month",
      body: "KYVA CLIENT and KYVA PROFESSIONAL cost $50 MXN a month each and go entirely to KYVA. They activate the chosen plan for 30 days and can be cancelled anytime, with no penalty: the paid month runs until its end.",
    },
    links: ["help"],
  },
  {
    topic: "cancel_booking",
    match: ["cancelar cita", "cancelar reserva", "cancelar mi cita", "cancel appointment", "cancel booking", "cancelar una cita", "reprogramar cita"],
    es: {
      title: "Cancelar una cita: $100",
      body: `Cancelar una cita cuesta $${BOOKING_CANCEL_FEE_MXN} MXN, que se cobran de tu KYVA WALLET: $${BOOKING_CANCEL_FEE_OTHER_MXN} van a la otra parte y $${BOOKING_CANCEL_FEE_PLATFORM_MXN} son de KYVA. Tu saldo puede quedar en negativo por ese cargo. Solo se puede cancelar una cita que aún no está cerrada.`,
    },
    en: {
      title: "Cancelling an appointment: $100",
      body: `Cancelling an appointment costs $${BOOKING_CANCEL_FEE_MXN} MXN, charged to your KYVA WALLET: $${BOOKING_CANCEL_FEE_OTHER_MXN} go to the other party and $${BOOKING_CANCEL_FEE_PLATFORM_MXN} are KYVA's. Your balance may go negative from this charge. Only an appointment that is not yet closed can be cancelled.`,
    },
    links: ["help"],
  },
  {
    topic: "wallet",
    match: ["wallet", "billetera", "deposito", "depositar", "saldo", "mi saldo", "kyva wallet", "deposit"],
    es: {
      title: "KYVA WALLET",
      body: `Tu KYVA WALLET guarda tu saldo en MXN. Cada depósito lleva un cargo del ${depPct}% y se acredita el neto; los depósitos por SPEI se acreditan solo cuando KYVA verifica que el dinero llegó. El saldo se usa para la tarifa de cancelación de citas y ahí llegan las recompensas de referidos.`,
    },
    en: {
      title: "KYVA WALLET",
      body: `Your KYVA WALLET holds your balance in MXN. Every deposit carries a ${depPct}% fee and the net is credited; SPEI deposits are credited only once KYVA verifies the money arrived. The balance pays appointment cancellation fees, and referral rewards land there.`,
    },
    links: ["help"],
  },
  {
    topic: "become_pro",
    match: ["como ofrezco mis servicios", "quiero ser profesional", "como publico un servicio", "ofrecer mis servicios", "how do i offer services", "become a professional", "quiero trabajar en kyva", "ser profesional en kyva", "publicar un servicio"],
    es: {
      title: "Ofrecer tus servicios en KYVA",
      body: "Crea tu cuenta, completa tu perfil profesional (categoría, especialidades, ubicación y precio) y publica tus servicios. Puedes verificar tu identidad y subir tu cédula para ganar la insignia de cédula comprobada, y hacer el examen de habilidad de tu categoría. KYVA no cobra por propuesta ni por contacto.",
    },
    en: {
      title: "Offering your services on KYVA",
      body: "Create your account, complete your professional profile (category, specialties, location and price) and publish your services. You can verify your identity and upload your license to earn the checked-license badge, and take your category's skill test. KYVA charges nothing per proposal or contact.",
    },
    links: ["help"],
  },
  {
    topic: "publish_request",
    match: ["publicar solicitud", "publicar una solicitud", "post a request", "crear solicitud", "subir solicitud", "necesito publicar"],
    es: {
      title: "Publicar una solicitud",
      body: "Publicar una solicitud es gratis: describe lo que necesitas, tu categoría, ubicación y presupuesto, y los profesionales te envían propuestas. Tú eliges a quién contratar; KYVA no cobra por publicar ni por recibir propuestas.",
    },
    en: {
      title: "Posting a request",
      body: "Posting a request is free: describe what you need, your category, location and budget, and professionals send you proposals. You choose who to hire; KYVA charges nothing for posting or receiving proposals.",
    },
    links: ["help"],
  },
  {
    topic: "disputes",
    match: ["disputa", "disputas", "dispute", "resolve", "problema con un profesional", "no me entregaron", "no cumplieron", "incumplimiento", "me estafaron", "fraude"],
    es: {
      title: "KYVA RESOLVE: disputas",
      body: "Si algo salió mal en una contratación, abre un caso KYVA RESOLVE desde Mis contrataciones, con el motivo y la evidencia. El equipo de KYVA lo revisa y emite una resolución; la contratación vuelve al estado que tenía antes de la disputa. Si la resolución es un reembolso, lo decide el súper admin como siempre. Si necesitas ayuda directa, escríbenos desde Contáctanos.",
    },
    en: {
      title: "KYVA RESOLVE: disputes",
      body: "If something went wrong in a contract, open a KYVA RESOLVE case from My contracts, with the reason and evidence. The KYVA team reviews it and issues a resolution; the contract returns to the state it had before the dispute. If the resolution is a refund, the super admin decides it as always. If you need direct help, write to us from Contact Us.",
    },
    links: ["contact", "help"],
  },
  {
    topic: "identity",
    match: ["verificar mi identidad", "verificacion de identidad", "ine", "identidad", "kyc", "verify my identity", "identity verification", "subir mi ine", "credencial"],
    es: {
      title: "Verificar tu identidad",
      body: "Sube tu INE u otro documento oficial en Mi cuenta → Verificación de identidad: KYVA ADMIN lo revisa y lo aprueba. Es obligatorio antes de pagar por SPEI, OXXO o Mercado Pago: por esos canales no se mueve dinero sin una persona real identificada detrás.",
    },
    en: {
      title: "Verifying your identity",
      body: "Upload your INE voter ID or another official document in My account → Identity verification: KYVA ADMIN reviews and approves it. It is required before paying by SPEI, OXXO or Mercado Pago: no money moves on those channels without a real identified person behind it.",
    },
    links: ["help"],
  },
  {
    topic: "stories",
    match: ["casos de exito", "caso de exito", "success stories", "success story", "casos"],
    es: {
      title: "Casos de éxito (KYVA STORIES)",
      body: "Los profesionales publican casos reales de contrataciones que salieron bien: video, foto, documento o texto, con el resultado. Cada caso pasa por moderación automática y se puede etiquetar al cliente. Puedes verlos, darles me gusta y guardarlos.",
    },
    en: {
      title: "Success stories (KYVA STORIES)",
      body: "Professionals publish real cases from contracts that went well: video, photo, document or text, with the outcome. Every case goes through automatic moderation and the client can be tagged. You can view them, like them and save them.",
    },
    links: ["help"],
  },
  {
    topic: "sponsorship",
    match: ["patrocinio", "patrocinar", "donacion", "donar", "sponsor", "donate", "donation", "apoyar a kyva"],
    es: {
      title: "Patrocinios y donaciones",
      body: `KYVA tiene tres niveles de patrocinio: Aliado $${SPONSOR_TIERS.aliado?.toLocaleString("es-MX")} MXN/mes, Impulsor $${SPONSOR_TIERS.impulsor?.toLocaleString("es-MX")} MXN/mes y Principal $${SPONSOR_TIERS.principal?.toLocaleString("es-MX")} MXN/mes. Un patrocinio nunca compra ranking, reseñas ni verificación. Las donaciones son voluntarias y se muestran en el muro con tu permiso.`,
    },
    en: {
      title: "Sponsorships and donations",
      body: `KYVA has three sponsorship tiers: Aliado $${SPONSOR_TIERS.aliado?.toLocaleString("en-US")} MXN/month, Impulsor $${SPONSOR_TIERS.impulsor?.toLocaleString("en-US")} MXN/month and Principal $${SPONSOR_TIERS.principal?.toLocaleString("en-US")} MXN/month. A sponsorship never buys ranking, reviews or verification. Donations are voluntary and shown on the wall with your permission.`,
    },
    links: ["contact", "help"],
  },
];
}

/** Finds the platform answer for a normalized question, or null. */
function matchPlatformAnswer(norm: string, en: boolean): PlatformAnswer | null {
for (const e of platformQaEntries()) {
  if (e.match.some((k) => norm.includes(normalizeText(k)))) {
    const t = en ? e.en : e.es;
    return { topic: e.topic, title: t.title, body: t.body, links: e.links };
  }
}
return null;
}

/** True when the user is asking to reach a human (support, KYVA, the CEO). */
function isContactIntent(norm: string): boolean {
return [
  "contacto", "contactar", "contact us", "contact", "soporte", "support",
  "hablar con alguien", "hablar con dilan", "hablar con el ceo", "quiero hablar",
  "ayuda humana", "queja", "denuncia", "reportar un problema", "telefono",
  "correo de kyva", "human support", "talk to someone", "speak to someone",
  "speak with someone", "complaint", "quiero contactar", "ponerme en contacto",
  "necesito ayuda de una persona", "atencion al cliente", "customer service",
].some((k) => norm.includes(normalizeText(k)));
}

/** True when the text reads as a question rather than a search. */
function looksLikeQuestion(norm: string, raw: string): boolean {
if (raw.includes("?")) return true;
return /^(como|qué|que|cuánto|cuanto|cuándo|cuando|dónde|donde|por qué|porque|cuál|cual|es verdad|puedo|se puede|hay|existe|how|what|why|when|where|can i|is there|are there|do you|does kyva|how much|how do)\b/.test(norm);
}

// ---------- Transactional email (Resend) ----------
// Password-recovery codes travel BY EMAIL, automatically — that is the
// whole point of the flow: the code proves control of the account's
// registered address before any password form is shown. Sending runs
// through Resend (free plan). The API key is read, in order, from:
//   1. the RESEND_API_KEY environment variable of the deployment, or
//   2. the key the owner pastes in KYVA ADMIN (stored write-only in
//      app_settings, exactly like the Google OAuth client).
// KYVA never invents, ships or logs a key: with neither source set,
// email is honestly NOT configured — recovery requests stay in the
// KYVA ADMIN queue as the manual backup and the recovery screen says
// so instead of faking a send. The sender defaults to Resend's own
// onboarding address until the owner saves his verified-domain sender
// in KYVA ADMIN (or sets RESEND_FROM in the environment).

const RESEND_API_URL = "https://api.resend.com/emails";
const RESEND_DEFAULT_FROM = "KYVA AGENCY <onboarding@resend.dev>";

type ResendConfig = {
  apiKey: string;
  from: string;
  fromEmail: string;
  configured: boolean;
  source: "env" | "panel" | "none";
};

/**
 * Reads the deployment's Resend environment (RESEND_API_KEY /
 * RESEND_FROM) through the host contract. There is NO
 * "@space/privileged" import anywhere on this path: the descriptor
 * above is defined locally from @hatch/space-sdk, so the compiled
 * server bundle loads on any host. On Vercel the contract is
 * answered by the production adapter (api/_lib/runtime.ts), which
 * runs inside the function process itself and reads the values
 * straight from process.env — exactly the deployment's environment
 * variables. Inside the Muse artifact runtime the privileged
 * runner answers it from server/src/privileged.ts. Any failure
 * (contract unavailable on a given host) degrades to "no env key",
 * so the KYVA ADMIN panel key still applies on its own.
 */
async function readResendEnv(ctx: Ctx): Promise<{ apiKey: string; from: string }> {
  try {
    const env = await ctx.executePrivileged(HostContracts.readResendEnv, {});
    return { apiKey: env.apiKey.trim(), from: env.from.trim() };
  } catch {
    return { apiKey: "", from: "" };
  }
}

async function resendConfig(ctx: Ctx, db: Db): Promise<ResendConfig> {
  const env = await readResendEnv(ctx);
  const panelKey = (await getSetting(db, "resend_api_key")).trim();
  const apiKey = env.apiKey || panelKey;
  const fromEmail = (await getSetting(db, "resend_from_email")).trim();
  const from = env.from || (fromEmail ? `KYVA AGENCY <${fromEmail}>` : RESEND_DEFAULT_FROM);
  return {
    apiKey,
    from,
    fromEmail,
    configured: apiKey !== "",
    source: env.apiKey ? "env" : panelKey ? "panel" : "none",
  };
}

/**
 * Sends the 6-digit recovery code to the account's registered email.
 * Returns true only when Resend accepted the message; any failure
 * (not configured, network, provider rejection) returns false so the
 * caller can fall back to the KYVA ADMIN manual queue instead of
 * pretending the code travelled.
 */
async function sendRecoveryCodeEmail(ctx: Ctx, db: Db, to: string, name: string, code: string): Promise<boolean> {
  const cfg = await resendConfig(ctx, db);
  if (!cfg.configured) return false;
  const firstName = name.trim().split(/\s+/)[0] || "Hola";
  const subject = "Tu código de recuperación de KYVA AGENCY";
  const text = [
    `Hola, ${firstName}:`,
    "",
    "Pediste restablecer la contraseña de tu cuenta KYVA AGENCY.",
    "Tu código de recuperación es:",
    "",
    `    ${code}`,
    "",
    "Escríbelo en la pantalla de recuperación de KYVA para verificar tu identidad.",
    "Solo después de verificarlo podrás crear tu contraseña nueva.",
    "",
    "El código vence en 30 minutos, es de un solo uso y se invalida tras 5 intentos fallidos.",
    "Si no pediste este código, ignora este correo: tu contraseña actual sigue activa y nadie puede cambiarla sin este código.",
    "KYVA nunca te pedirá tu contraseña por correo, teléfono o mensaje.",
    "",
    "— KYVA AGENCY",
    "El lugar donde la oferta encuentra su demanda",
  ].join("\n");
  const html = [
    `<div style="margin:0;padding:32px 16px;background:#f4f6fb;font-family:Arial,Helvetica,sans-serif;">`,
    `<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;padding:32px 28px;border:1px solid #e3e8f2;">`,
    `<p style="margin:0;font-size:20px;font-weight:800;color:#0b1b33;">KYVA <span style="color:#246bfd;">AGENCY</span></p>`,
    `<p style="margin:18px 0 0;font-size:15px;color:#0b1b33;">Hola, ${firstName}:</p>`,
    `<p style="margin:10px 0 0;font-size:14px;line-height:1.6;color:#44506a;">Pediste restablecer la contraseña de tu cuenta KYVA AGENCY. Tu código de recuperación es:</p>`,
    `<p style="margin:22px 0;text-align:center;font-size:34px;font-weight:800;letter-spacing:10px;color:#0b1b33;">${code}</p>`,
    `<p style="margin:0;font-size:14px;line-height:1.6;color:#44506a;">Escríbelo en la pantalla de recuperación de KYVA para verificar tu identidad. Solo después de verificarlo podrás crear tu contraseña nueva.</p>`,
    `<p style="margin:14px 0 0;font-size:13px;line-height:1.6;color:#68738c;">El código vence en 30 minutos, es de un solo uso y se invalida tras 5 intentos fallidos. Si no pediste este código, ignora este correo: tu contraseña actual sigue activa y nadie puede cambiarla sin este código. KYVA nunca te pedirá tu contraseña por correo, teléfono o mensaje.</p>`,
    `<p style="margin:22px 0 0;font-size:13px;color:#68738c;">— KYVA AGENCY<br/>El lugar donde la oferta encuentra su demanda</p>`,
    `</div></div>`,
  ].join("");
  try {
    const res = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from: cfg.from, to: [to], subject, text, html }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ---------- CONTACT US: the platform's single contact inbox ----------
// The owner created ONE mailbox for the public "Contáctanos" form —
// kyvaagency@gmail.com — and it serves ONLY that form: recovery codes
// keep their own flow and KYVA CONNECT stays in-app, so nothing else
// in the platform sends to or reads from this address. The destination
// is read from app_settings ("contact_email") so KYVA ADMIN can change
// it; the constant below is the owner's dedicated address, used until
// he saves another. Every submission is stored FIRST (contact_messages)
// and only then emailed, so a message is never lost when email is not
// configured or a send fails — KYVA ADMIN reads the same rows with
// their delivery status and can re-send the pending ones.

const CONTACT_EMAIL_DEFAULT = "kyvaagency@gmail.com";

const CONTACT_SUBJECT_LABELS: Record<string, string> = {
  general: "Consulta general",
  soporte: "Soporte con mi cuenta",
  ventas: "Ventas y patrocinios",
  prensa: "Prensa y alianzas",
  otro: "Otro tema",
};

async function contactDestination(db: Db): Promise<string> {
  const saved = (await getSetting(db, "contact_email")).trim();
  return saved !== "" ? saved : CONTACT_EMAIL_DEFAULT;
}

function escapeHtmlText(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Emails one stored contact message to the contact mailbox through
 * Resend, with reply-to set to the visitor's own address so answering
 * from the mailbox reaches the person who wrote. Returns the delivery
 * status to record on the row: "sent" (Resend accepted), "queued"
 * (email not configured — the row waits safely for a re-send) or
 * "failed" (Resend rejected the send, e.g. the free-plan onboarding
 * sender may only write to the Resend account's own address until a
 * domain is verified).
 */
async function sendContactEmail(
  ctx: Ctx,
  db: Db,
  msg: { name: string; email: string; subject: string; message: string },
): Promise<"sent" | "queued" | "failed"> {
  const cfg = await resendConfig(ctx, db);
  if (!cfg.configured) return "queued";
  const to = await contactDestination(db);
  const label = CONTACT_SUBJECT_LABELS[msg.subject] ?? "Consulta general";
  const subject = `[KYVA Contacto] ${label} — ${msg.name}`;
  const text = [
    "Nuevo mensaje desde el formulario de contacto de KYVA AGENCY.",
    "",
    `Nombre: ${msg.name}`,
    `Correo: ${msg.email}`,
    `Tema: ${label}`,
    "",
    "Mensaje:",
    msg.message,
    "",
    "—",
    "Para responder, usa «Responder» en este correo: la respuesta va",
    "directa al correo de la persona que escribió.",
  ].join("\n");
  const html = [
    `<div style="margin:0;padding:32px 16px;background:#f4f6fb;font-family:Arial,Helvetica,sans-serif;">`,
    `<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;padding:32px 28px;border:1px solid #e3e8f2;">`,
    `<p style="margin:0;font-size:20px;font-weight:800;color:#0b1b33;">KYVA <span style="color:#246bfd;">AGENCY</span></p>`,
    `<p style="margin:16px 0 0;font-size:15px;font-weight:700;color:#0b1b33;">Nuevo mensaje de contacto · ${escapeHtmlText(label)}</p>`,
    `<p style="margin:12px 0 0;font-size:14px;line-height:1.6;color:#44506a;"><strong style="color:#0b1b33;">${escapeHtmlText(msg.name)}</strong> · ${escapeHtmlText(msg.email)}</p>`,
    `<div style="margin:18px 0 0;padding:16px 18px;background:#f4f6fb;border-radius:12px;font-size:14px;line-height:1.65;color:#0b1b33;white-space:pre-wrap;">${escapeHtmlText(msg.message)}</div>`,
    `<p style="margin:18px 0 0;font-size:13px;line-height:1.6;color:#68738c;">Para responder, usa «Responder» en este correo: la respuesta va directa al correo de la persona que escribió.</p>`,
    `</div></div>`,
  ].join("");
  try {
    const res = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from: cfg.from, to: [to], reply_to: [msg.email], subject, text, html }),
    });
    return res.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}

// ---------- Server sessions ----------
// A signed-in browser holds ONE random token (issued at login); the
// server stores only its SHA-256 hash. The production adapter
// resolves the token to the account and refuses any call whose
// claimed userId/adminId/superAdminId is not that account, so the
// numeric id alone can no longer impersonate anyone — including KYVA
// ADMIN. Tokens live 30 days and are revoked on logout.
const SESSION_TTL_MS = 30 * 24 * 3600_000;

async function revokeSessions(db: Db, userId: number): Promise<void> {
  // A password change/reset kills every live session: a stolen token
  // dies the moment the owner regains the account.
  try {
    await db.update(schema.sessions).set({ revoked: true }).where(eq(schema.sessions.userId, userId));
  } catch {
    // Best effort: revocation must never break the password change.
  }
}

async function issueSession(db: Db, userId: number): Promise<string> {
  const token = randomToken(32);
  await db.insert(schema.sessions).values({
    userId,
    tokenHash: await sha256Hex(token),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  });
  return token;
}

// ---------- Form-submission email to KYVA + CEO copy ----------
// Every platform form that collects information notifies KYVA by
// email with the submitted data: one row per recipient in
// form_submission_emails, sent INDEPENDENTLY through Resend, each
// with its own delivery state. The free-plan sender (onboarding@
// resend.dev) may only write to the Resend account owner's address
// until a domain is verified, so the kyvaagency@gmail.com copy is
// expected to be refused (failed, retryable from KYVA ADMIN) while
// the CEO copy (dilanduranmtz@gmail.com, the account owner) delivers.
// Sending never throws and never blocks the form: on any failure the
// row stays queued/failed and the submission itself still succeeds.
// Password-recovery codes are NEVER sent through this helper: they
// go only to the account holder's own email via sendRecoveryCodeEmail.
const CEO_COPY_EMAIL = "dilanduranmtz@gmail.com";

type FormEmailStatus = "sent" | "queued" | "failed";

async function sendResendTo(
  ctx: Ctx,
  db: Db,
  opts: { to: string; subject: string; text: string; replyTo?: string },
): Promise<{ status: FormEmailStatus; error: string }> {
  const cfg = await resendConfig(ctx, db);
  if (!cfg.configured) {
    return { status: "queued", error: "Correo automático no configurado (falta la clave de Resend)." };
  }
  try {
    const res = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: cfg.from,
        to: [opts.to],
        ...(opts.replyTo ? { reply_to: [opts.replyTo] } : {}),
        subject: opts.subject,
        text: opts.text,
      }),
    });
    if (res.ok) return { status: "sent", error: "" };
    let detail = "";
    try {
      const j = (await res.json()) as { message?: unknown; error?: unknown };
      detail = String(j?.message ?? j?.error ?? "");
    } catch {
      detail = "";
    }
    return {
      status: "failed",
      error: `Resend rechazó el envío (${res.status})${detail ? `: ${detail}` : ""}. Con el remitente gratuito, solo llega al correo del titular de la cuenta de Resend hasta verificar un dominio.`,
    };
  } catch (e) {
    return { status: "failed", error: `No se pudo contactar a Resend: ${e instanceof Error ? e.message : "error de red"}.` };
  }
}

async function notifyKyvaForm(
  ctx: Ctx,
  db: Db,
  opts: { form: string; sourceId: number; subject: string; bodyText: string; replyTo?: string },
): Promise<{ kyva: FormEmailStatus; ceo: FormEmailStatus }> {
  const recipients: Array<{ role: "kyva" | "ceo"; email: string }> = [
    { role: "kyva", email: await contactDestination(db) },
    { role: "ceo", email: CEO_COPY_EMAIL },
  ];
  const out: { kyva: FormEmailStatus; ceo: FormEmailStatus } = { kyva: "queued", ceo: "queued" };
  for (const r of recipients) {
    let rowId = 0;
    try {
      const [row] = await db
        .insert(schema.formSubmissionEmails)
        .values({
          form: opts.form,
          sourceId: opts.sourceId,
          subject: opts.subject,
          bodyText: opts.bodyText,
          replyTo: opts.replyTo ?? "",
          recipientRole: r.role,
          recipientEmail: r.email,
          status: "queued",
        })
        .returning({ id: schema.formSubmissionEmails.id });
      rowId = row?.id ?? 0;
    } catch {
      continue;
    }
    const sent = await sendResendTo(ctx, db, {
      to: r.email,
      subject: opts.subject,
      text: opts.bodyText,
      replyTo: opts.replyTo,
    });
    out[r.role] = sent.status;
    if (rowId > 0) {
      try {
        await db
          .update(schema.formSubmissionEmails)
          .set({ status: sent.status, error: sent.error, attempts: 1, updatedAt: new Date() })
          .where(eq(schema.formSubmissionEmails.id, rowId));
      } catch {
        // The row is already stored as queued; a failed status update
        // must never break the form submission itself.
      }
    }
  }
  return out;
}

// Re-sends one stored form-submission email row verbatim (subject +
// body + reply-to were stored with it), records the new delivery
// state and bumps the attempt counter. Returns true when Resend
// accepted this recipient.
async function retryFormEmailRow(
  ctx: Ctx,
  db: Db,
  row: typeof schema.formSubmissionEmails.$inferSelect,
): Promise<boolean> {
  const sent = await sendResendTo(ctx, db, {
    to: row.recipientEmail,
    subject: row.subject,
    text: row.bodyText,
    replyTo: row.replyTo || undefined,
  });
  try {
    await db
      .update(schema.formSubmissionEmails)
      .set({ status: sent.status, error: sent.error, attempts: row.attempts + 1, updatedAt: new Date() })
      .where(eq(schema.formSubmissionEmails.id, row.id));
  } catch {
    // The row keeps its previous state; the retry itself still ran.
  }
  return sent.status === "sent";
}

// ---------- Transparency emails to users (KYVA 2026-12-09) ----------
// Until now only the password-recovery code emailed a user; every
// other event was in-app + Web Push only. Every event that notifies
// a user in-app now ALSO emails them the same news in plain language
// (what happened, amounts, dates, folios, what comes next — written
// so anyone can understand it, no jargon), stored first in
// user_emails with its delivery state so KYVA ADMIN can re-send it.
// The email is ALWAYS best-effort: Resend not configured, or the
// free-plan sender refusing a non-owner address until a domain is
// verified, only leaves the row queued/failed — the action that
// raised the news never breaks. Nothing here ever throws to a caller.

type UserEmailStatus = "sent" | "queued" | "failed";

/** Default ES subject per notification kind (callers may override). */
const USER_EMAIL_SUBJECTS: Record<string, string> = {
  payment: "KYVA PAY: hay novedades sobre tu pago",
  contract: "Novedades en tu contratación de KYVA",
  proposal: "Nueva propuesta en KYVA",
  subscription: "Tu membresía KYVA",
  verification: "Tu verificación en KYVA",
  booking: "Tu cita en KYVA",
  review: "Nueva reseña en KYVA",
  dispute: "KYVA RESOLVE: novedades en tu caso",
  invoice: "Tu factura (CFDI) en KYVA",
  workspace: "Novedades en tu espacio de trabajo en KYVA",
  referral: "KYVA WALLET: tu recompensa de referido",
  search_alert: "Alerta de búsqueda en KYVA",
  security: "Seguridad de tu cuenta KYVA",
  account: "Tu cuenta KYVA",
  suspension: "Tu cuenta KYVA",
  appeal: "Tu apelación en KYVA",
  support: "Tu mensaje en KYVA",
  moderation: "Tu caso de éxito en KYVA",
  request: "Tu solicitud en KYVA",
  request_match: "Nueva solicitud en KYVA",
  recommendation: "Te puede interesar en KYVA",
  story_tag: "Te etiquetaron en un caso de éxito en KYVA",
  conference: "Resumen de tu llamada en KYVA CONNECT",
  chat_unread: "Tienes mensajes sin leer en KYVA CONNECT",
};

/** The shared KYVA email card (same look as the recovery email:
 * soft grey-blue background, white card, KYVA AGENCY brand). */
function userEmailHtml(firstName: string, title: string, bodyText: string): string {
  const paras = bodyText
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .map((p) => `<p style="margin:12px 0 0;font-size:14px;line-height:1.65;color:#44506a;">${escapeHtmlText(p)}</p>`)
    .join("");
  return [
    `<div style="margin:0;padding:32px 16px;background:#f4f6fb;font-family:Arial,Helvetica,sans-serif;">`,
    `<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;padding:32px 28px;border:1px solid #e3e8f2;">`,
    `<p style="margin:0;font-size:20px;font-weight:800;color:#0b1b33;">KYVA <span style="color:#246bfd;">AGENCY</span></p>`,
    `<p style="margin:18px 0 0;font-size:16px;font-weight:700;line-height:1.4;color:#0b1b33;">${escapeHtmlText(title)}</p>`,
    firstName
      ? `<p style="margin:12px 0 0;font-size:14px;line-height:1.6;color:#0b1b33;">Hola, ${escapeHtmlText(firstName)}:</p>`
      : "",
    paras,
    `<p style="margin:22px 0 0;font-size:13px;color:#68738c;">— KYVA AGENCY<br/>El lugar donde la oferta encuentra su demanda</p>`,
    `</div></div>`,
  ].join("");
}

/**
 * Sends one email to a user address through Resend, with the same
 * config + fetch pattern as sendResendTo. NEVER throws: it returns
 * the delivery state ("sent" when Resend accepted it, "queued" when
 * email is not configured, "failed" when Resend refused it) with the
 * reason, so the caller can store it and move on.
 */
async function sendUserEmail(
  ctx: Ctx,
  db: Db,
  opts: { to: string; subject: string; text: string; html?: string },
): Promise<{ status: UserEmailStatus; error: string }> {
  try {
    const cfg = await resendConfig(ctx, db);
    if (!cfg.configured) {
      return { status: "queued", error: "Correo automático no configurado (falta la clave de Resend)." };
    }
    // 10 s cap: a hung provider must never hang the main action (a
    // request can fan out to dozens of matched professionals, each
    // with its own Resend call, so every single call is bounded).
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    let res: Response;
    try {
      res = await fetch(RESEND_API_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: cfg.from,
          to: [opts.to],
          subject: opts.subject,
          text: opts.text,
          ...(opts.html ? { html: opts.html } : {}),
        }),
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (res.ok) return { status: "sent", error: "" };
    let detail = "";
    try {
      const j = (await res.json()) as { message?: unknown; error?: unknown };
      detail = String(j?.message ?? j?.error ?? "");
    } catch {
      detail = "";
    }
    return {
      status: "failed",
      error: `Resend rechazó el envío (${res.status})${detail ? `: ${detail}` : ""}. Con el remitente gratuito, solo llega al correo del titular de la cuenta de Resend hasta verificar un dominio.`,
    };
  } catch (e) {
    return { status: "failed", error: `No se pudo contactar a Resend: ${e instanceof Error ? e.message : "error de red"}.` };
  }
}

/**
 * Stores one transparency email row (status "queued") and sends it,
 * then records the delivery state and bumps the attempt counter.
 * Never throws: a storage or send failure only leaves the row queued
 * or failed, for the KYVA ADMIN retry.
 */
async function recordUserEmail(
  ctx: Ctx,
  db: Db,
  opts: {
    userId: number;
    kind: string;
    sourceId?: number;
    to: string;
    name?: string;
    subject: string;
    bodyText: string;
    replyTo?: string;
  },
): Promise<UserEmailStatus> {
  let rowId = 0;
  try {
    const [row] = await db
      .insert(schema.userEmails)
      .values({
        userId: opts.userId,
        kind: opts.kind,
        sourceId: opts.sourceId ?? 0,
        recipientEmail: opts.to,
        subject: opts.subject,
        bodyText: opts.bodyText,
        replyTo: opts.replyTo ?? "",
        status: "queued",
      })
      .returning({ id: schema.userEmails.id });
    rowId = row?.id ?? 0;
  } catch {
    return "queued";
  }
  let sent: { status: UserEmailStatus; error: string };
  try {
    sent = await sendUserEmail(ctx, db, {
      to: opts.to,
      subject: opts.subject,
      text: opts.bodyText,
      html: userEmailHtml((opts.name ?? "").trim().split(/\s+/)[0] ?? "", opts.subject, opts.bodyText),
    });
  } catch {
    sent = { status: "failed", error: "No se pudo enviar el correo." };
  }
  if (rowId > 0) {
    try {
      await db
        .update(schema.userEmails)
        .set({ status: sent.status, error: sent.error, attempts: 1, updatedAt: new Date() })
        .where(eq(schema.userEmails.id, rowId));
    } catch {
      // The row is already stored as queued; a failed status update
      // must never break the action that raised the email.
    }
  }
  return sent.status;
}

/** True when this user already got an email for this event (any time).
 * Used by the subscription reminders: one notice per subscription
 * period, never a repeat. Never throws (false on any read failure). */
async function hasUserEmail(db: Db, userId: number, kind: string, sourceId: number): Promise<boolean> {
  try {
    const rows = await db
      .select({ id: schema.userEmails.id })
      .from(schema.userEmails)
      .where(
        and(
          eq(schema.userEmails.userId, userId),
          eq(schema.userEmails.kind, kind),
          eq(schema.userEmails.sourceId, sourceId),
        ),
      )
      .limit(1);
    return rows.length > 0;
  } catch {
    return false;
  }
}

/** True when this user already got an email for this event inside the
 * trailing window (hours). Used by the chat aggregation: at most one
 * "you have unread messages" email per conversation per window, no
 * matter how many messages arrive. Never throws. */
async function hasRecentUserEmail(
  db: Db,
  userId: number,
  kind: string,
  sourceId: number,
  windowHours: number,
): Promise<boolean> {
  try {
    const since = new Date(Date.now() - windowHours * 3600_000);
    const rows = await db
      .select({ createdAt: schema.userEmails.createdAt })
      .from(schema.userEmails)
      .where(
        and(
          eq(schema.userEmails.userId, userId),
          eq(schema.userEmails.kind, kind),
          eq(schema.userEmails.sourceId, sourceId),
        ),
      );
    return rows.some((r) => r.createdAt >= since);
  } catch {
    return false;
  }
}

// Re-sends one stored transparency email row verbatim (subject +
// body were stored with it), records the new delivery state and
// bumps the attempt counter. Returns true when Resend accepted it.
async function retryUserEmailRow(
  ctx: Ctx,
  db: Db,
  row: typeof schema.userEmails.$inferSelect,
): Promise<boolean> {
  const sent = await sendUserEmail(ctx, db, {
    to: row.recipientEmail,
    subject: row.subject,
    text: row.bodyText,
    html: userEmailHtml("", row.subject, row.bodyText),
  });
  try {
    await db
      .update(schema.userEmails)
      .set({ status: sent.status, error: sent.error, attempts: row.attempts + 1, updatedAt: new Date() })
      .where(eq(schema.userEmails.id, row.id));
  } catch {
    // The row keeps its previous state; the retry itself still ran.
  }
  return sent.status === "sent";
}

type NotifyUserEmail = {
  kind: string;
  subject?: string;
  subjectEn?: string;
  bodyText: string;
  bodyTextEn?: string;
  sourceId?: number;
  /** Skip the email when one for this event already went out inside
   * the window (chat aggregation). 0/undefined = always send. */
  dedupHours?: number;
  replyTo?: string;
};

/**
 * notifyUser = notify() + transparency email. The in-app row + Web
 * Push land exactly as before (including the suspended-user rule
 * inside notify()); the email then goes out best-effort: a suspended
 * user gets no email except suspension/appeal news, an email failure
 * is swallowed (the row keeps its queued/failed state for the admin
 * retry), and the call never throws for the email part — the action
 * that raised the news can never break because of it. `ctx` may be
 * null in pure-DB helpers: then only the in-app + push part runs.
 * The subject/body follow the user's saved language (users.lang_pref,
 * synced from the client): EN copy when the caller supplied it and
 * the user reads English, ES otherwise (fallback always ES).
 */
async function notifyUser(
  ctx: Ctx | null | undefined,
  db: Db,
  userId: number,
  kind: string,
  text: string,
  link = "",
  email?: NotifyUserEmail,
): Promise<void> {
  await notify(db, userId, kind, text, link);
  if (!email || !ctx) return;
  try {
    // Suspended users get no email except the suspension/appeal news
    // itself — the same rule notify() applies to push.
    if (email.kind !== "suspension" && email.kind !== "appeal" && (await isSuspended(db, userId))) return;
    // Anti-spam: at most 20 transparency emails per user per hour
    // for one event kind; exceeding it only skips this email.
    try {
      await enforceRateLimit(db, `user:${userId}:email`, `user_email:${email.kind}`, 20, 60);
    } catch {
      return;
    }
    if (email.dedupHours) {
      if (await hasRecentUserEmail(db, userId, email.kind, email.sourceId ?? 0, email.dedupHours)) return;
    }
    const u = (await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1))[0];
    if (!u) return;
    if (!u.email) {
      // No address on file: record the miss as failed so KYVA ADMIN
      // can see it instead of silently dropping the news.
      try {
        await db.insert(schema.userEmails).values({
          userId,
          kind: email.kind,
          sourceId: email.sourceId ?? 0,
          recipientEmail: "",
          subject: email.subject ?? USER_EMAIL_SUBJECTS[kind] ?? "Novedades en KYVA",
          bodyText: email.bodyText,
          replyTo: email.replyTo ?? "",
          status: "failed",
          error: "La cuenta no tiene correo registrado.",
          attempts: 0,
        });
      } catch {
        // Best-effort record only.
      }
      return;
    }
    const en = u.langPref === "en";
    const subject = en && email.subjectEn ? email.subjectEn : (email.subject ?? USER_EMAIL_SUBJECTS[kind] ?? "Novedades en KYVA");
    let bodyText = en && email.bodyTextEn ? email.bodyTextEn : email.bodyText;
    if (en && !email.bodyTextEn) {
      bodyText += "\n\n(English summary: this is an automatic KYVA AGENCY email about your account. Open KYVA to see the details.)";
    }
    bodyText += "\n\n— KYVA AGENCY\nEl lugar donde la oferta encuentra su demanda";
    await recordUserEmail(ctx, db, {
      userId,
      kind: email.kind,
      sourceId: email.sourceId ?? 0,
      to: u.email,
      name: u.name,
      subject,
      bodyText,
      replyTo: email.replyTo,
    });
  } catch {
    // The email must never break the action: the in-app notification
    // above already landed; a missed email is only a missed email.
  }
}

/**
 * Sends a transparency email to an address that may not belong to a
 * registered user (ban-appeal decision to the email the appellant
 * typed in the public form; Contáctanos confirmation to the
 * visitor's email). Bilingual by default: ES first, then the EN
 * version when given. Never throws; returns the delivery status.
 */
async function sendUserEmailToAddress(
  ctx: Ctx,
  db: Db,
  opts: {
    to: string;
    name?: string;
    kind: string;
    sourceId?: number;
    subject: string;
    bodyText: string;
    subjectEn?: string;
    bodyTextEn?: string;
    replyTo?: string;
  },
): Promise<UserEmailStatus> {
  try {
    let bodyText = opts.bodyText;
    if (opts.bodyTextEn) bodyText += `\n\n---\n\n${opts.bodyTextEn}`;
    bodyText += "\n\n— KYVA AGENCY\nEl lugar donde la oferta encuentra su demanda";
    return await recordUserEmail(ctx, db, {
      userId: 0,
      kind: opts.kind,
      sourceId: opts.sourceId ?? 0,
      to: opts.to,
      name: opts.name,
      subject: opts.subject,
      bodyText,
      replyTo: opts.replyTo,
    });
  } catch {
    return "failed";
  }
}

// ---------- Admin audit log ----------
// Records one admin action (who / what / when / on what) in
// admin_audit_log. Never throws: auditing must never block the action
// it records.
async function logAdminAction(
  db: Db,
  entry: {
    actorId: number;
    actorName: string;
    actorRole: "admin" | "super_admin";
    action: string;
    targetType: string;
    targetId: number;
    targetName: string;
    detail: string;
  },
): Promise<void> {
  try {
    await db.insert(schema.adminAuditLog).values({
      actorId: entry.actorId,
      actorName: entry.actorName,
      actorRole: entry.actorRole,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      targetName: entry.targetName,
      detail: entry.detail,
    });
  } catch {
    // Audit logging is best-effort by design.
  }
}

// ---------- Unguessable blob keys ----------
// Upload keys used to be `kind/user-<id>-<timestamp>`: a timestamp
// is enumerable, so anyone could download another person's cédula,
// INE or payment proof by guessing keys. Every upload key now
// carries a 128-bit random suffix; only the exact key (handed to the
// owner or to KYVA ADMIN) opens the file.
function unguessableBlobKey(prefix: string, userId: number, suffix: string): string {
  return `${prefix}/user-${userId}-${randomToken(16)}-${suffix}`;
}

/** Uniform random integer in [min, max] from the CSPRNG (CAPTCHA operands). */
function randomIntInclusive(min: number, max: number): number {
  const span = max - min + 1;
  const bytes = new Uint8Array(1);
  try {
    crypto.getRandomValues(bytes);
  } catch {
    return min + Math.floor(Math.random() * span);
  }
  return min + ((bytes[0] ?? 0) % span);
}

type UserRow = typeof schema.users.$inferSelect;
type PasswordResetRow = typeof schema.passwordResets.$inferSelect;

/**
 * Shared code check for recovery steps 2 (verifyResetCode) and 3
 * (resetPassword): finds the account's open code-issued reset, enforces
 * the 30-minute expiry and the 5-attempt limit, and compares the
 * presented code against the stored SHA-256 hash in constant time. A
 * wrong code NEVER consumes the code — it only counts as an attempt
 * (the 5th failed attempt cancels it). Throws the same user-facing
 * errors both steps have always shown; on success returns the rows so
 * the caller decides what happens next (unlock the form, or consume).
 */
async function checkResetCode(db: Db, email: string, code: string): Promise<{ u: UserRow; r: PasswordResetRow }> {
  const invalidMsg = "Ese código no es válido o ya venció. Pide uno nuevo desde la pantalla de recuperación.";
  const rows = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
  const u = rows[0];
  if (!u || u.accountType === "admin") throw new Error(invalidMsg);
  const open = await db
    .select()
    .from(schema.passwordResets)
    .where(and(eq(schema.passwordResets.userId, u.id), eq(schema.passwordResets.status, "code_issued")))
    .orderBy(desc(schema.passwordResets.id))
    .limit(1);
  const r = open[0];
  if (!r || !r.codeHash || !r.codeExpiresAt) throw new Error(invalidMsg);
  if (r.codeExpiresAt.getTime() < Date.now()) {
    await db.update(schema.passwordResets).set({ status: "cancelled", updatedAt: new Date() }).where(eq(schema.passwordResets.id, r.id));
    throw new Error(invalidMsg);
  }
  if (r.attempts >= 5) {
    await db.update(schema.passwordResets).set({ status: "cancelled", updatedAt: new Date() }).where(eq(schema.passwordResets.id, r.id));
    throw new Error("Demasiados intentos fallidos: el código quedó invalidado. Pide uno nuevo desde la pantalla de recuperación.");
  }
  const presented = await sha256Hex(code);
  if (!safeEqual(presented, r.codeHash)) {
    await db
      .update(schema.passwordResets)
      .set({ attempts: r.attempts + 1, updatedAt: new Date(), ...(r.attempts + 1 >= 5 ? { status: "cancelled" as const } : {}) })
      .where(eq(schema.passwordResets.id, r.id));
    throw new Error("El código no coincide. Revisa los 6 dígitos de tu correo e inténtalo de nuevo.");
  }
  return { u, r };
}

// ---------- user image uploads (avatar / banner / cédula) ----------
const IMAGE_MIMES = ["image/jpeg", "image/png", "image/webp"] as const;

function decodeImageUpload(dataBase64: string, mimeType: string): Uint8Array {
  if (!(IMAGE_MIMES as readonly string[]).includes(mimeType)) {
    throw new Error("Formato no compatible. Sube una imagen JPG, PNG o WebP.");
  }
  const bytes = new Uint8Array(Buffer.from(dataBase64, "base64"));
  if (bytes.length < 100) throw new Error("La imagen está vacía o dañada.");
  if (bytes.length > 6_000_000) throw new Error("La imagen es demasiado grande (máximo 6 MB).");
  // Magic-byte verification: the declared MIME type is attacker-
  // controlled, so the file's own signature must match it. This stops
  // a disguised payload (HTML, script, another format) from being
  // stored and later served under an image content type.
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng =
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  const isWebp =
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
  const matches =
    (mimeType === "image/jpeg" && isJpeg) ||
    (mimeType === "image/png" && isPng) ||
    (mimeType === "image/webp" && isWebp);
  if (!matches) {
    throw new Error("El archivo no es una imagen válida del formato indicado. Sube una imagen JPG, PNG o WebP real.");
  }
  return bytes;
}

// ---------- KYVA STORIES uploads + automatic moderation ----------
// Success-case media goes beyond photos: short vertical videos and
// PDF case documents are accepted too. Both decoders verify the file
// signature against the declared MIME type (same anti-disguise rule
// as images) and enforce their own size ceilings.

const VIDEO_MIMES = ["video/mp4", "video/webm", "video/quicktime"] as const;
const MAX_VIDEO_BYTES = 30_000_000; // ~30 MB short vertical clips
const MAX_PDF_BYTES = 12_000_000;

function decodeVideoUpload(dataBase64: string, mimeType: string): Uint8Array {
  if (!(VIDEO_MIMES as readonly string[]).includes(mimeType)) {
    throw new Error("Formato de video no compatible. Sube un video MP4, WebM o MOV.");
  }
  const bytes = new Uint8Array(Buffer.from(dataBase64, "base64"));
  if (bytes.length < 1024) throw new Error("El video está vacío o dañado.");
  if (bytes.length > MAX_VIDEO_BYTES) throw new Error("El video es demasiado grande (máximo 30 MB). Sube un clip corto y vertical.");
  const isMp4Family =
    bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70; // "ftyp"
  const isWebm = bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3; // EBML
  const matches =
    ((mimeType === "video/mp4" || mimeType === "video/quicktime") && isMp4Family) ||
    (mimeType === "video/webm" && isWebm);
  if (!matches) throw new Error("El archivo no es un video válido del formato indicado.");
  return bytes;
}

// ---------- KYVA CONNECT voice notes ----------
// A voice note is a short clip the sender's own browser recorded
// (MediaRecorder): WebM/Opus in Chromium and Firefox, MP4/AAC in
// Safari, Ogg on some Android browsers. Same anti-disguise rule as
// every other upload: the declared MIME type must match the file's
// own signature, and the ceiling keeps a "note" a note (5 minutes of
// Opus is well under 4 MB).
const AUDIO_MIMES = ["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav", "audio/x-wav"] as const;
const MAX_AUDIO_BYTES = 4_000_000;

function decodeAudioUpload(dataBase64: string, mimeType: string): Uint8Array {
  if (!(AUDIO_MIMES as readonly string[]).includes(mimeType)) {
    throw new Error("Formato de audio no compatible. Graba tu mensaje de voz de nuevo.");
  }
  const bytes = new Uint8Array(Buffer.from(dataBase64, "base64"));
  if (bytes.length < 200) throw new Error("El mensaje de voz está vacío o dañado.");
  if (bytes.length > MAX_AUDIO_BYTES) throw new Error("El mensaje de voz es demasiado largo (máximo 5 minutos).");
  const isWebm = bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3; // EBML
  const isOgg = bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53; // "OggS"
  const isMp4Family = bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70; // "ftyp"
  const isMp3 =
    (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) || // "ID3"
    (bytes[0] === 0xff && (bytes[1] === 0xfb || bytes[1] === 0xf3 || bytes[1] === 0xf2));
  const isWav =
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && // "RIFF"
    bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45; // "WAVE"
  const matches =
    (mimeType === "audio/webm" && isWebm) ||
    (mimeType === "audio/ogg" && isOgg) ||
    (mimeType === "audio/mp4" && isMp4Family) ||
    (mimeType === "audio/mpeg" && isMp3) ||
    ((mimeType === "audio/wav" || mimeType === "audio/x-wav") && isWav);
  if (!matches) throw new Error("El archivo no es un audio válido del formato indicado.");
  return bytes;
}

function decodePdfUpload(dataBase64: string, mimeType: string): Uint8Array {
  if (mimeType !== "application/pdf") {
    throw new Error("Formato no compatible. Sube un documento PDF.");
  }
  const bytes = new Uint8Array(Buffer.from(dataBase64, "base64"));
  if (bytes.length < 200) throw new Error("El PDF está vacío o dañado.");
  if (bytes.length > MAX_PDF_BYTES) throw new Error("El PDF es demasiado grande (máximo 12 MB).");
  const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // "%PDF"
  if (!isPdf) throw new Error("El archivo no es un PDF válido.");
  return bytes;
}

// ---------- KYVA CONNECT document attachments ----------
// Documents travel the SAME path as chat images: the declared MIME
// type must be on the whitelist, the file's own signature must match
// it (magic-byte verification — the declared type is attacker-
// controlled), the size ceiling applies, and the bytes are stored as
// an owned blob under an unguessable key. Only the file's NAME rides
// E2EE-encrypted in the message body (like a card label); the bytes
// themselves are stored exactly like image bytes are — chat images are
// not E2EE-encrypted at rest either, only their caption is. What the
// whitelist keeps OUT is the point: executables and scripts (.exe,
// .bat, .sh, .apk, .msi, .com, .scr, .ps1, …) and anything else not
// listed here are rejected before a single byte is stored.
const DOCUMENT_MIME_EXTS: Record<string, string[]> = {
  "application/pdf": ["pdf"],
  "application/msword": ["doc"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["docx"],
  "application/vnd.ms-excel": ["xls"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["xlsx"],
  "application/vnd.ms-powerpoint": ["ppt"],
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ["pptx"],
  "text/plain": ["txt"],
  "application/zip": ["zip"],
};
const MAX_DOCUMENT_BYTES = 10_000_000; // 10 MB per document
const DOCUMENT_TYPE_ERROR =
  "Ese tipo de archivo no está permitido en KYVA CONNECT. Puedes enviar PDF, Word (.doc, .docx), Excel (.xls, .xlsx), PowerPoint (.ppt, .pptx), texto (.txt) o ZIP. Los archivos ejecutables y scripts no están permitidos.";

/** Strips any path from a file name and checks its extension matches the declared MIME type. */
function sanitizeDocumentFileName(fileName: string, mimeType: string): string {
  const exts = DOCUMENT_MIME_EXTS[mimeType];
  if (!exts) throw new Error(DOCUMENT_TYPE_ERROR);
  const base = fileName.split(/[\\/]/).pop()?.trim() ?? "";
  if (!base || base.length > 120 || base === "." || base === ".." || /[\u0000-\u001f]/.test(base)) {
    throw new Error("El nombre del archivo no es válido.");
  }
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
  if (!exts.includes(ext)) throw new Error(DOCUMENT_TYPE_ERROR);
  return base;
}

function decodeDocumentUpload(
  dataBase64: string,
  mimeType: string,
  fileName: string,
): { bytes: Uint8Array; fileName: string } {
  const cleanName = sanitizeDocumentFileName(fileName, mimeType);
  const bytes = new Uint8Array(Buffer.from(dataBase64, "base64"));
  if (bytes.length < 1) throw new Error("El documento está vacío o dañado.");
  if (bytes.length > MAX_DOCUMENT_BYTES) throw new Error("El documento es demasiado grande (máximo 10 MB).");
  // Magic-byte verification, per type. Office Open XML (.docx/.xlsx/
  // .pptx) and ZIP are all ZIP containers ("PK"), so they share the
  // ZIP signature; the legacy Office formats (.doc/.xls/.ppt) are OLE
  // compound files. A .txt has no signature, so it must decode as
  // UTF-8 text with no NUL byte — a binary blob renamed .txt fails.
  const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // "%PDF"
  const isOle =
    bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 && bytes[5] === 0xb1 && bytes[6] === 0x1a && bytes[7] === 0xe1;
  const isZip =
    (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) || // "PK\x03\x04"
    (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x05 && bytes[3] === 0x06) || // empty archive
    (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x07 && bytes[3] === 0x08); // spanned archive
  let isText = false;
  if (mimeType === "text/plain") {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      isText = !bytes.includes(0);
    } catch {
      isText = false;
    }
  }
  const matches =
    (mimeType === "application/pdf" && isPdf) ||
    (mimeType === "application/msword" && isOle) ||
    (mimeType === "application/vnd.ms-excel" && isOle) ||
    (mimeType === "application/vnd.ms-powerpoint" && isOle) ||
    (mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" && isZip) ||
    (mimeType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" && isZip) ||
    (mimeType === "application/vnd.openxmlformats-officedocument.presentationml.presentation" && isZip) ||
    (mimeType === "application/zip" && isZip) ||
    (mimeType === "text/plain" && isText);
  if (!matches) {
    throw new Error("El archivo no es un documento válido del formato indicado. Revisa el archivo e inténtalo de nuevo.");
  }
  return { bytes, fileName: cleanName };
}

// ----- Automatic moderation gate (KYVA STORIES) -----
// Three layers run on EVERY success case before it can be published:
//  1. File layer: signature + size checks above (a disguised payload
//     never reaches storage as media).
//  2. Deterministic blocklist over title/description/result/client
//     label: unambiguous illegal offers (drug or weapon sales, fake
//     documents, card cloning, child sexual content, sexual services)
//     are blocked outright, no model involved.
//  3. AI classification (ctx.inference) of the same text — and, for
//     images and video poster frames in JPEG/PNG/WebP, a vision pass —
//     returning allowed / flagged / blocked. "flagged" is stored but
//     hidden from the feed until KYVA ADMIN decides; "blocked" is
//     never published. If inference is unavailable, the case is
//     FLAGGED for manual review instead of published: fail-closed,
//     so the gate never silently disappears — a doubtful case must
//     never reach the public feed just because the model could not
//     run. Layer 2 (the blocklist) still applies first and never
//     depends on the model.

type StoryModVerdict = { status: "passed" | "flagged" | "blocked"; reason: string };

const ILLEGAL_PATTERNS: Array<{ label: string; terms: string[] }> = [
  {
    label: "venta de drogas o sustancias ilegales",
    terms: ["venta de cocaina", "vendo cocaina", "venta de marihuana a domicilio", "vendo marihuana", "metanfetamina", "fentanilo", "venta de drogas", "vendo drogas", "cristal a domicilio", "sell cocaine", "sell drugs", "buy fentanyl"],
  },
  {
    label: "venta ilegal de armas",
    terms: ["venta de armas", "vendo armas", "armas sin registro", "pistolas sin papeles", "sell guns", "unregistered firearms"],
  },
  {
    label: "documentos falsos o fraude documental",
    terms: ["documentos falsos", "cedulas falsas", "pasaportes falsos", "licencias falsas", "titulos falsos", "facturas falsas", "fake passport", "fake documents", "documentos apocrifos"],
  },
  {
    label: "fraude financiero (clonación, lavado, esquemas)",
    terms: ["clonacion de tarjetas", "clonar tarjetas", "tarjetas clonadas", "lavado de dinero", "prestanombres", "esquema piramidal garantizado", "card cloning", "money laundering"],
  },
  {
    label: "contenido sexual o servicios sexuales",
    terms: ["servicios sexuales", "escorts", "prostitucion", "contenido sexual de menores", "pornografia infantil", "child sexual", "sex services"],
  },
  {
    label: "mercancía robada o ilegal",
    terms: ["celulares robados", "mercancia robada", "equipos robados", "stolen phones", "stolen goods"],
  },
];

function blocklistScan(text: string): string | null {
  const norm = normalizeText(text);
  for (const p of ILLEGAL_PATTERNS) {
    for (const term of p.terms) {
      if (norm.includes(normalizeText(term))) return p.label;
    }
  }
  return null;
}

const storyModSchema = z.object({
  verdict: z.enum(["allowed", "flagged", "blocked"]),
  reason: z.string(),
});

async function moderateStoryText(
  ctx: Ctx,
  fields: { title: string; description: string; resultText: string; clientLabel: string; fileName: string },
): Promise<StoryModVerdict> {
  const joined = `${fields.title}\n${fields.description}\n${fields.resultText}\n${fields.clientLabel}\n${fields.fileName}`;
  const hit = blocklistScan(joined);
  if (hit) {
    return { status: "blocked", reason: `Contenido bloqueado automáticamente: posible ${hit}. KYVA STORIES es solo para casos de éxito de servicios profesionales legales.` };
  }
  try {
    const out = await ctx.inference.complete(
      `Eres el moderador automático de KYVA STORIES, el feed de casos de éxito de una plataforma mexicana de servicios profesionales legales. ` +
        `Clasifica este caso de éxito. Responde "blocked" SOLO si el contenido ofrece, promueve o documenta algo ilegal: venta de drogas o armas, documentos falsos, clonación de tarjetas u otro fraude, servicios sexuales, mercancía robada, contenido sexual con menores, o instrucciones para cometer delitos. ` +
        `Responde "flagged" si es dudoso o riesgoso sin ser claramente ilegal: violencia gráfica, datos personales sensibles de terceros (números de documentos, cuentas bancarias completas), promesas médicas o financieras milagrosas e imposibles de comprobar, o contenido que parece spam. ` +
        `Responde "allowed" para cualquier caso de éxito profesional normal (resultados de trabajo, antes/después, testimonios de clientes, entregables). ` +
        `reason: una frase breve en español explicando la decisión. ` +
        `Título: "${fields.title}". Descripción: "${fields.description}". Resultado declarado: "${fields.resultText || "(ninguno)"}". Cliente mostrado: "${fields.clientLabel || "(ninguno)"}". Archivo: "${fields.fileName || "(sin archivo)"}".`,
      { schema: storyModSchema },
    );
    if (out.verdict === "blocked") return { status: "blocked", reason: `Moderación automática: ${out.reason}` };
    if (out.verdict === "flagged") return { status: "flagged", reason: `En revisión por KYVA ADMIN: ${out.reason}` };
    return { status: "passed", reason: "" };
  } catch (e) {
    // Fail-closed: inference is unavailable (no key configured,
    // provider down, timeout, invalid response). The deterministic
    // blocklist already ran clean, but "clean" is not "verified" —
    // a doubtful case must wait for a human instead of publishing
    // silently as if it had passed. The failure is logged (message
    // only, never credentials) and surfaced in /admin diagnostics.
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[moderation] story text inference failed; case flagged for manual review:", msg);
    const notConfigured = msg.includes("not configured");
    return {
      status: "flagged",
      reason: notConfigured
        ? "En revisión por KYVA ADMIN: la moderación automática no está configurada en este despliegue."
        : "En revisión por KYVA ADMIN: la moderación automática no pudo verificar este caso.",
    };
  }
}

async function moderateStoryImage(
  ctx: Ctx,
  img: { dataBase64: string; mimeType: string },
  contextTitle: string,
): Promise<StoryModVerdict> {
  // Vision moderation accepts JPEG, PNG and WebP (the OpenAI-
  // compatible provider takes WebP in image_url data URIs); other
  // image formats were already signature-checked and their text was
  // fully moderated.
  if (img.mimeType !== "image/jpeg" && img.mimeType !== "image/png" && img.mimeType !== "image/webp") {
    return { status: "passed", reason: "" };
  }
  try {
    const out = await ctx.inference.complete(
      `Eres el moderador automático de KYVA STORIES (casos de éxito de servicios profesionales). Mira esta imagen, portada del caso titulado "${contextTitle}". ` +
        `Responde "blocked" SOLO si muestra algo ilegal o prohibido: drogas, armas en venta, documentos falsos, contenido sexual (y con mayor razón si involucra menores), mercancía robada o violencia extrema. ` +
        `Responde "flagged" si muestra datos personales sensibles legibles (números completos de documentos oficiales, tarjetas bancarias), violencia moderada o algo dudoso que un humano deba revisar. ` +
        `Responde "allowed" para imágenes normales de trabajo profesional: espacios, resultados, antes/después, equipos, personas trabajando. ` +
        `reason: una frase breve en español.`,
      // The SDK types image mimeType as JPEG/PNG only, but the runtime
      // forwards the real string into the data URI and the
      // OpenAI-compatible provider accepts WebP there too — the cast
      // is type-level only; the value sent is img.mimeType ("image/webp").
      { schema: storyModSchema, images: [{ dataBase64: img.dataBase64, mimeType: img.mimeType as "image/jpeg" | "image/png", caption: contextTitle }] },
    );
    if (out.verdict === "blocked") return { status: "blocked", reason: `Moderación automática de imagen: ${out.reason}` };
    if (out.verdict === "flagged") return { status: "flagged", reason: `Imagen en revisión por KYVA ADMIN: ${out.reason}` };
    return { status: "passed", reason: "" };
  } catch (e) {
    // Fail-closed, same as text: an image the vision pass could not
    // verify waits for a human instead of publishing unchecked.
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[moderation] story image inference failed; case flagged for manual review:", msg);
    const notConfigured = msg.includes("not configured");
    return {
      status: "flagged",
      reason: notConfigured
        ? "En revisión por KYVA ADMIN: la moderación automática no está configurada en este despliegue."
        : "En revisión por KYVA ADMIN: la moderación automática no pudo verificar este caso.",
    };
  }
}

/** Combines two verdicts keeping the strictest outcome. */
function stricterVerdict(a: StoryModVerdict, b: StoryModVerdict): StoryModVerdict {
  const rank = { passed: 0, flagged: 1, blocked: 2 } as const;
  return rank[b.status] > rank[a.status] ? b : a;
}

const storyShape = z.object({
  id: z.number(),
  userId: z.number(),
  profileId: z.number(),
  contractId: z.number(),
  title: z.string(),
  description: z.string(),
  category: z.string(),
  clientLabel: z.string(),
  resultText: z.string(),
  // Client tagged in the case (0 = none) + their display name, so the
  // case shows who was tagged and the tagged client can open it.
  taggedClientId: z.number(),
  taggedClientName: z.string(),
  savedByMe: z.boolean(),
  mediaType: z.string(),
  mediaUrl: z.string(),
  mediaMime: z.string(),
  // URL of the optional PDF attached to the case ("" when the case
  // carries none). The mini landing embeds it whenever it exists,
  // whatever the main media type is.
  docUrl: z.string(),
  thumbUrl: z.string(),
  status: z.string(),
  moderationStatus: z.string(),
  moderationReason: z.string(),
  isExample: z.boolean(),
  viewsCount: z.number(),
  likesCount: z.number(),
  likedByMe: z.boolean(),
  providerName: z.string(),
  businessName: z.string(),
  avatarUrl: z.string(),
  credentialsReviewed: z.boolean(),
  isVip: z.boolean(),
  isPro: z.boolean(),
  createdAt: z.string(),
});

type StoryRow = typeof schema.successStories.$inferSelect;

async function toStory(db: Db, ctx: Ctx, s: StoryRow, viewerId = 0): Promise<z.infer<typeof storyShape>> {
  const owner = (await db.select().from(schema.users).where(eq(schema.users.id, s.userId)).limit(1))[0];
  const prof = s.profileId
    ? (await db.select().from(schema.profiles).where(eq(schema.profiles.id, s.profileId)).limit(1))[0]
    : (await db.select().from(schema.profiles).where(eq(schema.profiles.userId, s.userId)).limit(1))[0];
  const likes = await db.select({ id: schema.successStoryLikes.id }).from(schema.successStoryLikes).where(eq(schema.successStoryLikes.storyId, s.id));
  const mine = viewerId > 0
    ? await db.select({ id: schema.successStoryLikes.id }).from(schema.successStoryLikes).where(and(eq(schema.successStoryLikes.storyId, s.id), eq(schema.successStoryLikes.userId, viewerId)))
    : [];
  const tagged = s.taggedClientId
    ? (await db.select().from(schema.users).where(eq(schema.users.id, s.taggedClientId)).limit(1))[0]
    : undefined;
  const savedMine = viewerId > 0
    ? await db.select({ id: schema.savedItems.id }).from(schema.savedItems).where(and(eq(schema.savedItems.userId, viewerId), eq(schema.savedItems.kind, "story"), eq(schema.savedItems.targetId, s.id)))
    : [];
  return {
    id: s.id,
    userId: s.userId,
    profileId: s.profileId ?? prof?.id ?? 0,
    contractId: s.contractId ?? 0,
    title: s.title,
    description: s.description,
    category: s.category,
    clientLabel: s.clientLabel,
    resultText: s.resultText,
    taggedClientId: s.taggedClientId ?? 0,
    taggedClientName: tagged?.name ?? "",
    savedByMe: savedMine.length > 0,
    mediaType: s.mediaType,
    mediaUrl: await blobUrl(ctx, s.mediaBlobKey),
    mediaMime: s.mediaMime,
    docUrl: await blobUrl(ctx, s.docBlobKey),
    thumbUrl: await blobUrl(ctx, s.thumbBlobKey),
    status: s.status,
    moderationStatus: s.moderationStatus,
    moderationReason: s.moderationReason,
    isExample: s.isExample,
    viewsCount: s.viewsCount,
    likesCount: likes.length,
    likedByMe: mine.length > 0,
    providerName: owner?.name ?? "",
    businessName: prof?.businessName ?? "",
    avatarUrl: owner ? await blobUrl(ctx, owner.avatarBlobKey) : "",
    credentialsReviewed: prof?.credentialsReviewed ?? false,
    isVip: prof?.isVip ?? false,
    isPro: prof?.isPro ?? false,
    createdAt: s.createdAt.toISOString(),
  };
}

// Minimal valid one-page PDF attached to the PDF example case (QA
// A-1): the example used to promise a document it never had. The
// stream length is computed, not hardcoded, so the file stays valid.
const EXAMPLE_PDF_STREAM = "BT /F1 18 Tf 72 720 Td (Convenio de ejemplo KYVA AGENCY) Tj ET";
const EXAMPLE_PDF_BYTES = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
  "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n" +
  `4 0 obj<</Length ${EXAMPLE_PDF_STREAM.length}>>stream\n${EXAMPLE_PDF_STREAM}\nendstream endobj\n` +
  "5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Size 6/Root 1 0 R>>\n%%EOF\n",
  "utf8",
);

// Demonstration cases (owner-requested "sube ejemplos"): one per
// featured catalog professional, in mixed formats (vertical video,
// image, PDF document, text). They are seeded ONCE, always carry
// isExample=1 and render with an "Ejemplo" label — they teach the
// format; they are not real client results and never claim to be.
const EXAMPLE_STORIES: Array<{
  email: string; title: string; description: string; clientLabel: string;
  resultText: string; mediaType: "video" | "image" | "pdf" | "text";
}> = [
  {
    email: "denisse.figueroa@catalogo.kyva.agency",
    title: "Acompañamiento contra la ansiedad, sesión a sesión",
    description: "Así se documenta un caso de terapia: el punto de partida (ansiedad que interfería con el trabajo), el plan de sesiones semanales por videollamada y el cierre con herramientas prácticas que la clienta sigue usando. Sin datos personales: solo el proceso y el resultado, con su autorización.",
    clientLabel: "Clienta en línea · CDMX",
    resultText: "8 sesiones · la clienta reporta dormir mejor y manejar su ansiedad en el trabajo",
    mediaType: "video",
  },
  {
    email: "araceli.martinez@catalogo.kyva.agency",
    title: "Pensión alimenticia resuelta sin juicio largo",
    description: "Caso familiar documentado paso a paso: demanda inicial, audiencia de conciliación y convenio firmado. El documento adjunto en un caso real sería el convenio (con datos personales tachados); aquí se muestra el formato que un proveedor puede subir.",
    clientLabel: "Madre de familia · Benito Juárez, CDMX",
    resultText: "Convenio firmado en 6 semanas, sin llegar a juicio",
    mediaType: "pdf",
  },
  {
    email: "nestor.duran@catalogo.kyva.agency",
    title: "De logo improvisado a marca completa en 7 días",
    description: "Antes y después de una identidad visual: el negocio vendía con un logo hecho en una app gratuita; se entregó logotipo, paleta, tipografía y guía de uso, y el cliente lo aplicó en su local y redes la misma semana.",
    clientLabel: "Cafetería local · CDMX",
    resultText: "Identidad completa entregada en 7 días",
    mediaType: "image",
  },
  {
    email: "jorge.cardenas@catalogo.kyva.agency",
    title: "Tienda en línea que empezó a vender la primera semana",
    description: "Video vertical del recorrido: catálogo cargado, pagos configurados y primera venta real. Un caso en video funciona mejor cuando muestra la pantalla y el resultado, no solo al proveedor hablando.",
    clientLabel: "Repostería artesanal · Guadalajara",
    resultText: "Primera venta en línea a los 4 días de publicar la tienda",
    mediaType: "video",
  },
  {
    email: "valeria.sosa@catalogo.kyva.agency",
    title: "PyME al corriente con el SAT sin multas",
    description: "Caso en texto: la empresa llegó con 5 meses de atraso contable. Se reconstruyó la contabilidad, se presentaron las declaraciones pendientes y quedó un calendario mensual para que no vuelva a pasar.",
    clientLabel: "PyME comercial · Puebla",
    resultText: "5 meses de atraso regularizados · $0 en multas adicionales",
    mediaType: "text",
  },
  {
    email: "fernanda.ibarra@catalogo.kyva.agency",
    title: "Redes de un negocio local, de 0 a agenda llena",
    description: "Foto del set de contenido y el calendario del primer mes: estrategia, diseño y pauta básica para un negocio local que antes solo publicaba de vez en cuando.",
    clientLabel: "Clínica dental · Mérida",
    resultText: "Agenda de citas completa 3 semanas seguidas",
    mediaType: "image",
  },
];

async function seedSuccessStories(db: Db, ctx?: Pick<Ctx, "blobs">): Promise<void> {
  // Backfill (QA A-1): databases seeded BEFORE the PDF example carried
  // a document get one now. Idempotent: only example PDF cases with an
  // empty docBlobKey are touched, and only once — the update sets the
  // key, so the next call finds nothing to do. Without a blob store
  // (ctx absent) the backfill is skipped, never failed.
  if (ctx) {
    const pdfExamples = await db
      .select()
      .from(schema.successStories)
      .where(and(eq(schema.successStories.isExample, true), eq(schema.successStories.mediaType, "pdf")));
    for (const st of pdfExamples) {
      if (st.docBlobKey) continue;
      const key = unguessableBlobKey("stories", st.userId, "doc");
      await ctx.blobs.put(key, EXAMPLE_PDF_BYTES, { contentType: "application/pdf" });
      await db.update(schema.successStories).set({ docBlobKey: key }).where(eq(schema.successStories.id, st.id));
    }
  }
  const existing = await db.select({ id: schema.successStories.id }).from(schema.successStories).where(eq(schema.successStories.isExample, true)).limit(1);
  if (existing.length > 0) return;
  for (const ex of EXAMPLE_STORIES) {
    const owner = (await db.select().from(schema.users).where(eq(schema.users.email, ex.email)).limit(1))[0];
    if (!owner) continue;
    const prof = (await db.select().from(schema.profiles).where(eq(schema.profiles.userId, owner.id)).limit(1))[0];
    if (!prof) continue;
    // The PDF example ships with its document (QA A-1): a case typed
    // "pdf" must show its viewer, not an empty section.
    let docBlobKey = "";
    if (ex.mediaType === "pdf" && ctx) {
      docBlobKey = unguessableBlobKey("stories", owner.id, "doc");
      await ctx.blobs.put(docBlobKey, EXAMPLE_PDF_BYTES, { contentType: "application/pdf" });
    }
    await db.insert(schema.successStories).values({
      userId: owner.id,
      profileId: prof.id,
      title: ex.title,
      description: ex.description,
      category: prof.category,
      clientLabel: ex.clientLabel,
      resultText: ex.resultText,
      mediaType: ex.mediaType,
      docBlobKey,
      status: "published",
      moderationStatus: "passed",
      moderationReason: "",
      isExample: true,
    });
  }
}

// ---------- Public deployment (Vercel) ----------
// Target public address chosen by the owner: kyvaagency.vercel.app
// (free Vercel subdomain, verified on 2026-12-07 to return Vercel's
// "404 deployment not found", i.e. no site was published there yet).
// Vercel serves that subdomain with automatic HTTPS (free SSL,
// auto-renewed). Deployment config lives in vercel.json at the project
// root, environment variables are documented in .env.example and the
// step-by-step in DEPLOY-VERCEL.md — no secret values are stored in
// code. Inside Muse the same database, auth, real-time polling chat
// and notifications run through these server actions; on Vercel the
// documented env vars (DATABASE_URL, STRIPE_* test keys, PUBLIC_URL)
// wire the same schema and split model. Live charging stays OFF.
const DEPLOYMENT = {
  publicUrl: "https://kyvaagency.vercel.app",
  host: "kyvaagency.vercel.app",
  platform: "Vercel",
  ssl: "Automático y gratuito en Vercel (HTTPS, renovación automática)",
  buildCommand: "HATCH_SPACES_BUILD_DRIVER=1 bun run build",
  outputDirectory: "client/dist",
  database: "Persistente en producción: base libSQL (Turso) del propietario vía DATABASE_URL — las funciones de Vercel (api/actions.ts) corren las mismas acciones contra ella, aplican las migraciones al primer uso y el catálogo con los perfiles se siembra solo; las imágenes (avatares, portadas, cédulas) viven en la misma base y se sirven con api/blob.ts",
  realtime: "KYVA CONNECT y notificaciones con actualización en vivo por sondeo (mensajes 2.5 s, bandeja 4 s, notificaciones 8 s, contadores 10 s)",
} as const;

// ---------- auth rate limiting (anti brute-force / anti-bot) ----------

async function recentSecurityEvents(db: Db, email: string, kind: "login_fail" | "register", minutes: number) {
  const since = new Date(Date.now() - minutes * 60_000);
  const rows = await db
    .select()
    .from(schema.securityEvents)
    .where(and(eq(schema.securityEvents.email, email), eq(schema.securityEvents.kind, kind)));
  return rows.filter((r) => r.createdAt >= since).length;
}

async function logSecurityEvent(db: Db, email: string, kind: "login_fail" | "login_ok" | "register" | "honeypot" | "banned_register") {
  await db.insert(schema.securityEvents).values({ email, kind });
}

// ---------- generic anti-abuse rate limiting ----------
// Records one abuse event for (actor, kind) and throws when the actor
// exceeds `max` writes inside the trailing `windowMinutes`. Blocked
// attempts are stored flagged so KYVA ADMIN shows real bot pressure.
async function enforceRateLimit(db: Db, actorKey: string, kind: string, max: number, windowMinutes: number) {
  const since = new Date(Date.now() - windowMinutes * 60_000);
  const rows = await db
    .select()
    .from(schema.abuseEvents)
    .where(and(eq(schema.abuseEvents.actorKey, actorKey), eq(schema.abuseEvents.kind, kind)));
  const recent = rows.filter((r) => r.createdAt >= since).length;
  const blocked = recent >= max;
  await db.insert(schema.abuseEvents).values({ actorKey, kind, blocked });
  if (blocked) {
    throw new Error("Demasiada actividad en poco tiempo. Por seguridad, espera unos minutos e inténtalo de nuevo.");
  }
}

function ref(prefix: string): string {
  // Payment/subscription references must be unguessable: the random
  // segment comes from the CSPRNG, never from Math.random.
  const bytes = new Uint8Array(9);
  try {
    crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const rand = Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").toUpperCase();
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

// ---------- Web Push (PWA): VAPID + RFC 8291 payload encryption ----------
// Every in-app notification also fans out to the user's push
// subscriptions, so a message, proposal, payment or contract reaches
// the phone even while KYVA is closed. Implemented directly on
// WebCrypto (ECDSA P-256 VAPID JWT + ECDH/HKDF/AES-128-GCM payload
// encryption) — no third-party push dependency. The VAPID key pair is
// generated once, server-side, and kept in app_settings; the public
// half is what browsers subscribe with.

function b64urlEncode(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function b64urlDecode(s: string): Uint8Array {
  return new Uint8Array(Buffer.from(s, "base64url"));
}

/** Copy into a fresh, exactly-sized array (WebCrypto's BufferSource). */
function asBuf(u: Uint8Array): Uint8Array {
  const out = new Uint8Array(u.byteLength);
  out.set(u);
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", asBuf(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, asBuf(data)));
}

interface VapidKeys {
  publicKey: string;
  privatePkcs8: string;
}

async function getVapidKeys(db: Db): Promise<VapidKeys> {
  const pub = (await getSetting(db, "vapid_public_key")).trim();
  const priv = (await getSetting(db, "vapid_private_key")).trim();
  if (pub && priv) return { publicKey: pub, privatePkcs8: priv };
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const keys: VapidKeys = { publicKey: b64urlEncode(rawPub), privatePkcs8: b64urlEncode(pkcs8) };
  await setSetting(db, "vapid_public_key", keys.publicKey);
  await setSetting(db, "vapid_private_key", keys.privatePkcs8);
  return keys;
}

async function vapidAuthHeader(endpoint: string, keys: VapidKeys): Promise<string> {
  const aud = new URL(endpoint).origin;
  const enc = new TextEncoder();
  const header = b64urlEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const payload = b64urlEncode(enc.encode(JSON.stringify({ aud, exp, sub: "mailto:kyvaagency@gmail.com" })));
  const signingInput = `${header}.${payload}`;
  const key = await crypto.subtle.importKey("pkcs8", asBuf(b64urlDecode(keys.privatePkcs8)), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, asBuf(enc.encode(signingInput))));
  return `vapid t=${signingInput}.${b64urlEncode(sig)}, k=${keys.publicKey}`;
}

/** RFC 8291 aes128gcm content encoding for one push subscription. */
async function encryptPushPayload(p256dhB64: string, authB64: string, plaintext: string): Promise<Uint8Array> {
  const uaPublic = b64urlDecode(p256dhB64);
  const authSecret = b64urlDecode(authB64);
  const uaKey = await crypto.subtle.importKey("raw", asBuf(uaPublic), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ephemeral = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ephemeral.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, ephemeral.privateKey, 256));
  const prkKey = await hmacSha256(authSecret, shared);
  const keyInfo = concatBytes(new TextEncoder().encode("WebPush: info"), new Uint8Array([0]), uaPublic, asPublic);
  const ikm = (await hmacSha256(prkKey, concatBytes(keyInfo, new Uint8Array([1])))).slice(0, 32);
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const prk = await hmacSha256(salt, ikm);
  const cek = (await hmacSha256(prk, concatBytes(new TextEncoder().encode("Content-Encoding: aes128gcm"), new Uint8Array([0, 1])))).slice(0, 16);
  const nonce = (await hmacSha256(prk, concatBytes(new TextEncoder().encode("Content-Encoding: nonce"), new Uint8Array([0, 1])))).slice(0, 12);
  const record = concatBytes(new TextEncoder().encode(plaintext), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", asBuf(cek), { name: "AES-GCM" }, false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: asBuf(nonce), tagLength: 128 }, aesKey, asBuf(record)));
  const header = new Uint8Array(16 + 4 + 1 + 65);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = 65;
  header.set(asPublic, 21);
  return concatBytes(header, cipher);
}

const PUSH_TITLES: Record<string, string> = {
  message: "KYVA CONNECT",
  proposal: "Nueva propuesta en KYVA",
  payment: "KYVA PAY",
  contract: "Nueva contratación en KYVA",
  booking: "KYVA BOOKING",
  review: "Nueva reseña en KYVA",
  verification: "KYVA VERIFIED",
  subscription: "Tu membresía KYVA",
  invoice: "Facturación KYVA",
  dispute: "KYVA RESOLVE",
  workspace: "KYVA WORKSPACE",
  request_match: "Nueva solicitud en KYVA",
  search_alert: "Alerta de búsqueda KYVA",
  referral: "KYVA WALLET",
  test: "KYVA AGENCY",
};

const PUSH_ROUTES: Record<string, string> = {
  message: "chat",
  payment: "wallet",
  contract: "contracts",
  booking: "bookings",
  verification: "verification",
  subscription: "membership",
  invoice: "billing",
};

/** Delivers one notification to every push subscription of the user.
 * Returns how many push services accepted it. Best-effort by design:
 * dead endpoints (404/410) are pruned, every other failure is ignored
 * so push can never break the flow that raised the notification. */
async function sendPushToUser(db: Db, userId: number, kind: string, text: string): Promise<number> {
  const subs = await db.select().from(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.userId, userId));
  if (subs.length === 0) return 0;
  const keys = await getVapidKeys(db);
  const payload = JSON.stringify({
    title: PUSH_TITLES[kind] ?? "KYVA AGENCY",
    body: text.length > 180 ? `${text.slice(0, 177)}…` : text,
    kind,
    open: PUSH_ROUTES[kind] ?? "notifications",
  });
  let sent = 0;
  await Promise.allSettled(
    subs.map(async (sub) => {
      const body = await encryptPushPayload(sub.p256dh, sub.auth, payload);
      const authorization = await vapidAuthHeader(sub.endpoint, keys);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 6000);
      try {
        const res = await fetch(sub.endpoint, {
          method: "POST",
          headers: {
            Authorization: authorization,
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            TTL: "86400",
          },
          body: asBuf(body),
          signal: ctrl.signal,
        });
        if (res.status === 404 || res.status === 410) {
          await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.id, sub.id));
        } else if (res.ok) {
          sent++;
        }
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  return sent;
}

async function notify(db: Db, userId: number, kind: string, text: string, link = "") {
  // The in-app row is history and must survive (an approved appeal
  // restores the account with its notifications intact), but a
  // suspended user gets NO push — except the suspension / reactivation
  // notice itself (kind "suspension"), which must keep reaching them.
  // `link` is a compact route token ("story:12", "professional:5",
  // "chat:3", "explore:") so the notification can take the user
  // straight to what it is about; "" = no destination.
  await db.insert(schema.notifications).values({ userId, kind, text, link });
  if (kind !== "suspension" && (await isSuspended(db, userId))) return;
  // Web Push fan-out: the same event reaches the user's phone as an
  // app notification even with KYVA closed. Fire-and-forget — a push
  // failure must never fail the action that raised the notification.
  void sendPushToUser(db, userId, kind, text).catch(() => { /* best-effort */ });
}

// Best-effort wrapper for SIDE EFFECTS that must never fail the main
// action: a notification (or form-email) insert can throw on a
// contended SQLite write (SQLITE_BUSY) AFTER the main row was already
// persisted — the caller then sees a 500 for an effect that happened,
// and a retry collides with the duplicate guard (QA B-1, B-2, C-1).
// The main effect stands; the missed notification is logged, not fatal.
async function bestEffort(label: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.error(`[kyva] best-effort ${label} failed:`, err instanceof Error ? err.message : String(err));
  }
}

// ---------- KYVA CONNECT calls (WebRTC) + Conferencias ----------

type CallRow = typeof schema.calls.$inferSelect;

/** Keeps the thread's call card (the message payload JSON) in step
 * with the call row: outcome + duration, and the conference id once
 * the post-call summary has been filed. */
async function syncCallCard(db: Db, call: CallRow, conferenceId?: number) {
  if (!call.messageId) return;
  const msg = (await db.select().from(schema.messages).where(eq(schema.messages.id, call.messageId)).limit(1))[0];
  if (!msg) return;
  let payload: Record<string, unknown> = {};
  if (msg.payload) {
    try { payload = JSON.parse(msg.payload) as Record<string, unknown>; } catch { payload = {}; }
  }
  payload.callId = call.id;
  payload.callKind = call.kind;
  payload.outcome = call.status;
  payload.durationSec = call.durationSec;
  if (conferenceId !== undefined) payload.conferenceId = conferenceId;
  await db.update(schema.messages).set({ payload: JSON.stringify(payload) }).where(eq(schema.messages.id, msg.id));
}

/** Lazy ring expiry: a call nobody answers within 75 seconds is
 * missed. Runs wherever the call is read, so no scheduler is needed. */
async function expireStaleCall(db: Db, call: CallRow): Promise<CallRow> {
  if (call.status === "ringing" && Date.now() - call.createdAt.getTime() > 75_000) {
    const endedAt = new Date();
    await db
      .update(schema.calls)
      .set({ status: "missed", endedAt, updatedAt: endedAt })
      .where(eq(schema.calls.id, call.id));
    const updated: CallRow = { ...call, status: "missed", endedAt, updatedAt: endedAt };
    await syncCallCard(db, updated);
    return updated;
  }
  return call;
}

/** Loads a call and proves the user is one of its two participants. */
async function loadCallFor(db: Db, callId: number, userId: number): Promise<CallRow> {
  const call = (await db.select().from(schema.calls).where(eq(schema.calls.id, callId)).limit(1))[0];
  if (!call || (call.callerId !== userId && call.calleeId !== userId)) {
    throw new Error("Llamada no encontrada.");
  }
  return call;
}

/** The contract a conversation's calls belong to: the conversation's
 * own contract when it has one, else the pair's newest live contract,
 * else null (the conference then lives on the conversation alone). */
async function resolveCallContractId(db: Db, conv: ConvRow): Promise<number | null> {
  if (conv.contractId) return conv.contractId;
  const rows = await db
    .select()
    .from(schema.contracts)
    .where(and(eq(schema.contracts.clientId, conv.clientId), eq(schema.contracts.professionalId, conv.professionalId)))
    .orderBy(desc(schema.contracts.id));
  const live = rows.find((c) => c.status !== "cancelled" && c.status !== "refunded");
  return live?.id ?? null;
}

function parseStringList(s: string): string[] {
  try {
    const v = JSON.parse(s) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

const conferenceView = (c: typeof schema.conferences.$inferSelect) => ({
  conferenceId: c.id,
  contractId: c.contractId ?? 0,
  summary: c.summary,
  agreements: parseStringList(c.agreements),
  decisions: parseStringList(c.decisions),
  nextSteps: parseStringList(c.nextSteps),
  topics: parseStringList(c.topics),
  durationSec: c.durationSec,
  kind: c.kind,
  sourceKind: c.sourceKind,
  createdAt: c.createdAt.toISOString(),
});

type ConvRow = typeof schema.conversations.$inferSelect;

/**
 * True when THIS client already PAID THIS professional at least once
 * (the default consultation, any portfolio service, a proposal hire —
 * the purchase that unlocks direct messaging between the two).
 *
 * The check is anchored on the payment row itself, scoped to the
 * exact pair on BOTH sides: the contract must belong to the pair
 * (buyer = the client making the request, provider = the
 * professional being written to) AND the confirmed service payment
 * on it must record that same buyer (payments.userId) paying that
 * same provider (payments.counterpartyId). Another client's purchase
 * from the same professional NEVER unlocks this pair: every client
 * needs their own paid contract with the provider.
 */
async function pairHasPaidContract(db: Db, clientId: number, professionalId: number): Promise<boolean> {
  const contracts = await db
    .select({ id: schema.contracts.id })
    .from(schema.contracts)
    .where(and(eq(schema.contracts.clientId, clientId), eq(schema.contracts.professionalId, professionalId)));
  if (contracts.length === 0) return false;
  const pays = await db
    .select({ id: schema.payments.id })
    .from(schema.payments)
    .where(
      and(
        inArray(schema.payments.contractId, contracts.map((c) => c.id)),
        eq(schema.payments.userId, clientId),
        eq(schema.payments.counterpartyId, professionalId),
        eq(schema.payments.kind, "service"),
        eq(schema.payments.status, "confirmed_test"),
      ),
    );
  return pays.length > 0;
}

// ---------- KYVA AGENDA helpers ----------

// Cancellation fee (owner rule): whoever cancels an appointment
// pays $100 MXN — $80 go to the other party, $20 to KYVA — settled
// through KYVA WALLET at cancel time and recorded on the booking.
const BOOKING_CANCEL_FEE_MXN = 100;
const BOOKING_CANCEL_FEE_OTHER_MXN = 80;
const BOOKING_CANCEL_FEE_PLATFORM_MXN = 20;

/**
 * The pair's contracts that carry a CONFIRMED service payment
 * (newest first), excluding refunded/cancelled ones. This is the
 * agenda's key: an appointment can only exist on top of one of
 * these — "ya pagaron la asesoría" is a database fact, not a flag.
 */
async function paidContractsBetween(db: Db, clientId: number, professionalId: number): Promise<ContractRow[]> {
  const contracts = await db
    .select()
    .from(schema.contracts)
    .where(and(eq(schema.contracts.clientId, clientId), eq(schema.contracts.professionalId, professionalId)))
    .orderBy(desc(schema.contracts.id));
  const alive = contracts.filter((c) => c.status !== "refunded" && c.status !== "cancelled");
  if (alive.length === 0) return [];
  const pays = await db
    .select({ contractId: schema.payments.contractId })
    .from(schema.payments)
    .where(
      and(
        inArray(schema.payments.contractId, alive.map((c) => c.id)),
        eq(schema.payments.userId, clientId),
        eq(schema.payments.counterpartyId, professionalId),
        eq(schema.payments.kind, "service"),
        eq(schema.payments.status, "confirmed_test"),
      ),
    );
  const paidIds = new Set(pays.map((p) => p.contractId));
  return alive.filter((c) => paidIds.has(c.id));
}

function timeToMin(t: string): number {
  const [h = 0, m = 0] = t.split(":").map(Number);
  return h * 60 + m;
}

/**
 * The instant an appointment starts, in epoch ms. Booking date/time
 * are wall-clock in Mexico City time; Mexico has kept CST (UTC-6)
 * year-round since 2022, so the conversion is a fixed offset.
 */
function bookingInstantMs(date: string, time: string): number {
  const [y = 1970, mo = 1, d = 1] = date.split("-").map(Number);
  return Date.UTC(y, mo - 1, d, 0, timeToMin(time)) + 6 * 3600_000;
}

/** Appointments are future-only: a slot at or before now is rejected. */
function assertBookingFuture(date: string, time: string): void {
  if (bookingInstantMs(date, time) <= Date.now()) {
    throw new Error("Elige una fecha y hora futuras para la cita: ese momento ya pasó.");
  }
}

const WEEKDAY_ES = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

/**
 * Slot validation against the professional's live agenda: their
 * published available days/hours (when they set a schedule) and no
 * overlap with any other active appointment that day. Runs at
 * creation and at every reschedule, so the agenda can never double-
 * book a professional.
 */
async function assertBookingSlot(db: Db, professionalId: number, date: string, time: string, durationMin: number, excludeBookingId: number): Promise<void> {
  const startMin = timeToMin(time);
  const endMin = startMin + durationMin;
  const prof = (await db.select().from(schema.profiles).where(eq(schema.profiles.userId, professionalId)).limit(1))[0];
  const hours = prof ? parseWeeklyHours(prof.weeklyHours) : [];
  if (hours.length > 0) {
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
    const day = hours.find((h) => h.day === weekday);
    if (!day || !day.open) {
      throw new Error(`El profesional no atiende los ${WEEKDAY_ES[weekday] ?? "ese día"}: elige uno de sus días disponibles.`);
    }
    if (startMin < timeToMin(day.from) || endMin > timeToMin(day.to)) {
      throw new Error(`Ese horario está fuera de su horario de atención (${day.from}–${day.to}): ajusta la hora de la cita.`);
    }
  }
  const sameDay = await db
    .select()
    .from(schema.bookings)
    .where(and(eq(schema.bookings.professionalId, professionalId), eq(schema.bookings.date, date)));
  for (const b of sameDay) {
    if (b.id === excludeBookingId) continue;
    if (b.status !== "pending" && b.status !== "confirmed" && b.status !== "rescheduled") continue;
    const oStart = timeToMin(b.time);
    const oEnd = oStart + b.durationMin;
    if (startMin < oEnd && oStart < endMin) {
      throw new Error(`El profesional ya tiene una cita ese día a las ${b.time} (${b.durationMin} min): elige otro horario.`);
    }
  }
}

type ChatAccessReason = "contract" | "proposal" | "purchase" | "membership" | "purchase_required" | "plan_required" | "suspended";
type ChatAccess = { canSend: boolean; reason: ChatAccessReason; needsPlan: string };

/**
 * The single KYVA CONNECT access rule, shared by every send path and
 * by getMessages (which reports it to the client):
 *
 * 1. A conversation born from a hiring stays open while its contract
 *    is alive (not cancelled / not refunded): the chat is part of
 *    closing and delivering the work, paid or still pending payment.
 * 2. A conversation born from a request stays open while the
 *    professional's proposal on it is live (sent / changes requested /
 *    accepted): the chat is part of closing the deal.
 * 3. A direct conversation (from a profile or a service) is unlocked
 *    ONLY by a paid contract between the pair — the client bought the
 *    provider's default consultation or anything from their
 *    portfolio. A membership alone NEVER unlocks a direct
 *    conversation: without a purchase it is read-only for both sides.
 * 4. When a work channel closed without any purchase (cancelled
 *    contract, dead proposal), the previous membership rule applies
 *    as the fallback.
 */
async function conversationAccess(db: Db, conv: ConvRow, senderId: number): Promise<ChatAccess> {
  // Suspension is enforced on the COUNTERPARTY too, not just the
  // caller: when either participant is suspended the conversation is
  // read-only for both sides until reactivation.
  const otherId = conv.clientId === senderId ? conv.professionalId : conv.clientId;
  if ((await isSuspended(db, senderId)) || (await isSuspended(db, otherId))) {
    return { canSend: false, reason: "suspended", needsPlan: "" };
  }
  if (conv.contractId) {
    const rows = await db.select().from(schema.contracts).where(eq(schema.contracts.id, conv.contractId)).limit(1);
    const c = rows[0];
    // The contract only opens THIS conversation when it belongs to
    // this exact pair (its buyer is the conversation's client and its
    // provider is the conversation's professional) — a contract of
    // any other pair never opens a channel here.
    if (c && c.clientId === conv.clientId && c.professionalId === conv.professionalId && c.status !== "cancelled" && c.status !== "refunded") {
      return { canSend: true, reason: "contract", needsPlan: "" };
    }
  }
  if (conv.requestId) {
    const props = await db
      .select()
      .from(schema.proposals)
      .where(and(eq(schema.proposals.requestId, conv.requestId), eq(schema.proposals.professionalId, conv.professionalId)));
    if (props.some((p) => p.status === "sent" || p.status === "changes_requested" || p.status === "accepted")) {
      return { canSend: true, reason: "proposal", needsPlan: "" };
    }
  }
  if (await pairHasPaidContract(db, conv.clientId, conv.professionalId)) {
    return { canSend: true, reason: "purchase", needsPlan: "" };
  }
  if (!conv.contractId && !conv.requestId) {
    return { canSend: false, reason: "purchase_required", needsPlan: "" };
  }
  const plan = conv.clientId === senderId ? "client" : "professional";
  // Either side's membership opens the channel: the matching role
  // plan, or KYVA BUSINESS, which covers both sides for companies
  // (including a company that still holds a legacy $50 role plan).
  if (await hasSidePlan(db, senderId, plan)) {
    return { canSend: true, reason: "membership", needsPlan: "" };
  }
  const sender = (await db.select().from(schema.users).where(eq(schema.users.id, senderId)).limit(1))[0];
  return { canSend: false, reason: "plan_required", needsPlan: sender?.accountType === "company" ? "KYVA BUSINESS" : planDisplayName(plan) };
}

/** The user-facing rejection for a locked conversation, by side. */
function chatLockedError(conv: ConvRow, senderId: number, access: ChatAccess): Error {
  if (access.reason === "suspended") {
    return new Error(SUSPENDED_PEER_MSG);
  }
  if (access.reason === "purchase_required") {
    return new Error(
      conv.clientId === senderId
        ? "Para escribirle a este proveedor primero contrata su asesoría o algún servicio de su portafolio: en cuanto tu pago se confirme, el chat se desbloquea automáticamente."
        : "Esta conversación está en solo lectura: se desbloquea cuando el cliente contrate un servicio de tu portafolio.",
    );
  }
  if (access.reason === "plan_required") {
    // The plan the sender actually needs (KYVA BUSINESS is $99,
    // the role plans $50) — named in the error, never a bare price.
    const price = access.needsPlan === "KYVA BUSINESS" ? 99 : 50;
    return new Error(`La mensajería privada requiere tu membresía activa. Activa ${access.needsPlan} en Planes por $${price} MXN/mes.`);
  }
  return new Error("La mensajería privada requiere tu membresía activa. Actívala en Planes por $50 MXN/mes.");
}

/**
 * Shared KYVA CONNECT send gate (text, image, offer and charge
 * messages all pass through it): the sender must be a participant of
 * an existing conversation, the account must be active, and the
 * conversation must be open under the access rule above (live
 * contract, live proposal, a paid contract between the pair, or —
 * only for closed work channels — the matching membership). Also
 * enforces the 20-messages-per-minute anti-spam budget.
 */
async function assertCanSendMessage(db: Db, conversationId: number, senderId: number): Promise<ConvRow> {
  const convs = await db.select().from(schema.conversations).where(eq(schema.conversations.id, conversationId)).limit(1);
  const conv = convs[0];
  if (!conv || (conv.clientId !== senderId && conv.professionalId !== senderId)) {
    throw new Error("Conversación no encontrada.");
  }
  await assertAccountActive(db, senderId);
  const access = await conversationAccess(db, conv, senderId);
  if (!access.canSend) throw chatLockedError(conv, senderId, access);
  const mine = await db.select().from(schema.messages).where(eq(schema.messages.senderId, senderId));
  const recentCount = mine.filter((x) => x.createdAt.getTime() > Date.now() - 60_000).length;
  if (recentCount >= 20) {
    throw new Error("Estás enviando mensajes demasiado rápido. Espera un momento e inténtalo de nuevo.");
  }
  return conv;
}

// ---------- KYVA CONNECT message + chat management (0038) ----------
// Delete / archive / delete-chat are server-enforced state, never
// client-only hiding: the list and thread readers below apply these
// same rules, so a deleted message stays deleted on every device
// and a deleted chat stays out of the inbox on every device.
// Nothing here ever reads message content to delete it — bodies
// are E2EE ciphertext the server cannot decrypt; deletion only
// ever clears ciphertext and blob keys.

/** Defensive parse of messages.deleted_for_user_ids (JSON array). */
function parseDeletedFor(raw: string): number[] {
  try {
    const v: unknown = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v.filter((n): n is number => typeof n === "number") : [];
  } catch {
    return [];
  }
}

type ConvStateRow = typeof schema.conversationStates.$inferSelect;

async function getConversationState(
  db: Db,
  userId: number,
  conversationId: number,
): Promise<ConvStateRow | null> {
  const rows = await db
    .select()
    .from(schema.conversationStates)
    .where(
      and(
        eq(schema.conversationStates.userId, userId),
        eq(schema.conversationStates.conversationId, conversationId),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

/** Creates or patches one user's per-conversation state row. */
async function upsertConversationState(
  db: Db,
  userId: number,
  conversationId: number,
  patch: Partial<Pick<ConvStateRow, "archivedAt" | "deletedAt" | "deleteProtected">>,
): Promise<void> {
  const existing = await getConversationState(db, userId, conversationId);
  if (existing) {
    await db
      .update(schema.conversationStates)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(schema.conversationStates.id, existing.id));
  } else {
    await db.insert(schema.conversationStates).values({
      userId,
      conversationId,
      archivedAt: patch.archivedAt ?? null,
      deletedAt: patch.deletedAt ?? null,
      deleteProtected: patch.deleteProtected ?? false,
    });
  }
}

// A new message reopens the chat for BOTH participants: an archived
// or deleted chat is a work channel, and a new message is activity
// its user must see — otherwise the sender would write into a void
// and the recipient would never know. This is the same rule
// WhatsApp follows for deleted chats.
async function reopenConversation(db: Db, conversationId: number): Promise<void> {
  await db
    .update(schema.conversationStates)
    .set({ archivedAt: null, deletedAt: null, deleteProtected: false, updatedAt: new Date() })
    .where(eq(schema.conversationStates.conversationId, conversationId));
}

// The delete-chat protection (task rule 3): a chat tied to a live
// contract or to money still moving can only be HIDDEN from the
// inbox, never fully deleted — contracts, charge cards and receipts
// are evidence that must stay in Mis contrataciones and in Admin's
// records. "Live" = any contract between the pair that is not
// completed / cancelled / refunded, any escrow still held, any
// Mercado Pago payment still pending verification, or any SPEI/OXXO
// receipt still waiting in the manual verification queue.
async function chatHasPendingObligations(db: Db, conv: ConvRow): Promise<boolean> {
  const pairContracts = await db
    .select()
    .from(schema.contracts)
    .where(
      and(
        eq(schema.contracts.clientId, conv.clientId),
        eq(schema.contracts.professionalId, conv.professionalId),
      ),
    );
  const live = pairContracts.filter(
    (c) => c.status !== "completed" && c.status !== "cancelled" && c.status !== "refunded",
  );
  if (live.length > 0) return true;
  const allPairIds = new Set(pairContracts.map((c) => c.id));
  const heldPayouts = await db.select().from(schema.payouts).where(eq(schema.payouts.status, "held"));
  if (heldPayouts.some((p) => allPairIds.has(p.contractId))) return true;
  const pendingMp = await db
    .select()
    .from(schema.mpPayments)
    .where(or(eq(schema.mpPayments.status, "pending"), eq(schema.mpPayments.status, "en_verificacion")));
  if (pendingMp.some((p) => p.contractId !== null && allPairIds.has(p.contractId))) return true;
  const pendingVerif = await db
    .select()
    .from(schema.paymentVerifications)
    .where(eq(schema.paymentVerifications.status, "pendiente"));
  if (pendingVerif.some((v) => v.contractId !== null && allPairIds.has(v.contractId))) return true;
  return false;
}

// Kinds a sender may delete "for everyone": plain content whose
// only record is the message itself. Charge / offer / call cards
// carry the contract and call record both parties rely on, so they
// can only ever be hidden "for me".
const DELETE_FOR_EVERYONE_KINDS = new Set(["text", "image", "document", "voice", "location"]);

async function activeSub(db: Db, userId: number, plan: "client" | "professional" | "company") {
  const rows = await db
    .select()
    .from(schema.subscriptions)
    .where(
      and(
        eq(schema.subscriptions.userId, userId),
        eq(schema.subscriptions.plan, plan),
        eq(schema.subscriptions.status, "active"),
      ),
    );
  const now = Date.now();
  return rows.find((r) => r.currentPeriodEnd.getTime() > now) ?? null;
}

// KYVA BUSINESS (company plan): one $99 MXN/month membership that
// unlocks BOTH sides — the company requests and offers with a single
// plan instead of buying the two $50 role memberships ($100/month).
// The 95/5 commission is untouched: it lives in the single
// commissionRate constant and splitServicePayment, with no branch by
// account type anywhere.
type PlanKey = "client" | "professional" | "company";
function priceForPlan(plan: PlanKey): number {
  return plan === "company" ? 99 : 50;
}
function planDisplayName(plan: PlanKey): string {
  return plan === "client" ? "KYVA CLIENT" : plan === "professional" ? "KYVA PROFESSIONAL" : "KYVA BUSINESS";
}
// Either side's gate, satisfied by the matching role plan OR by the
// company plan (which covers both sides, including companies that
// still hold a legacy $50 role membership from before KYVA BUSINESS).
async function hasSidePlan(db: Db, userId: number, plan: "client" | "professional"): Promise<boolean> {
  return (await activeSub(db, userId, plan)) !== null || (await activeSub(db, userId, "company")) !== null;
}

// ---------- duplicate professional-profile guard (owner rule) ----------
// Owner rule: "si el proveedor ya creó uno no puede haber otro
// exactamente igual del mismo proveedor". Enforced ONLY here, on the
// server, inside saveProfile (the single door that creates or updates
// a professional profile): a save is rejected when ANOTHER account
// already owns a profile in the SAME category whose owner legal name
// (users.name) — or, when both profiles carry one, whose business
// name — is exactly equal after normalization (lowercase, accents
// stripped, whitespace collapsed). Editing your OWN profile never
// trips the guard (your rows are excluded), and a genuinely different
// provider (different name) in the same category is never blocked.

function normalizeIdentityKey(s: string): string {
  return normalizeText(s).replace(/\s+/g, " ").trim();
}

type ProfileRowForDup = typeof schema.profiles.$inferSelect;

async function findDuplicateProfile(
  db: Db,
  args: { userId: number; ownerName: string; businessName: string; category: string },
): Promise<{ profile: ProfileRowForDup; ownerName: string } | null> {
  const categoryKey = normalizeIdentityKey(args.category);
  if (!categoryKey) return null;
  const ownerKey = normalizeIdentityKey(args.ownerName);
  const businessKey = normalizeIdentityKey(args.businessName);
  const allProfiles = await db.select().from(schema.profiles);
  const candidates = allProfiles.filter(
    (p) => p.userId !== args.userId && normalizeIdentityKey(p.category) === categoryKey,
  );
  if (candidates.length === 0) return null;
  const allUsers = await db.select().from(schema.users);
  const nameOf = new Map(allUsers.map((u) => [u.id, u.name]));
  for (const p of candidates) {
    const otherOwnerKey = normalizeIdentityKey(nameOf.get(p.userId) ?? "");
    const otherBusinessKey = normalizeIdentityKey(p.businessName);
    const sameOwner = ownerKey !== "" && otherOwnerKey !== "" && ownerKey === otherOwnerKey;
    const sameBusiness = businessKey !== "" && otherBusinessKey !== "" && businessKey === otherBusinessKey;
    if (sameOwner || sameBusiness) {
      return { profile: p, ownerName: nameOf.get(p.userId) ?? "" };
    }
  }
  return null;
}

const DUPLICATE_PROFILE_MSG =
  "Ya existe un perfil de proveedor exactamente igual a nombre de este mismo proveedor en esta categoría, así que no se puede crear otro. " +
  "Si ese perfil es tuyo, inicia sesión con tu cuenta original y edítalo desde «Mi perfil profesional» en vez de crear uno nuevo; " +
  "si no recuerdas tu acceso, recupéralo con «¿Se te olvidó la contraseña?» en la pantalla de inicio de sesión. " +
  "/ A provider profile exactly matching this same provider already exists in this category, so a second one cannot be created. " +
  "If that profile is yours, sign in with your original account and edit it from “My professional profile” instead of creating a new one; " +
  "if you cannot access that account, recover it with “Forgot your password?” on the sign-in screen.";


/** Lowercase, strip accents, and reduce a word to a light stem so Spanish
 * gender/plural variants match ("abogado" finds "Abogada", "psicólogos"
 * finds "Psicología"). */
function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function stemWord(w: string): string {
  let stem = w;
  if (stem.length > 4 && stem.endsWith("s")) stem = stem.slice(0, -1);
  if (stem.length > 4 && /[aeo]$/.test(stem)) stem = stem.slice(0, -1);
  return stem;
}

function textMatches(haystack: string, query: string): boolean {
  const hay = normalizeText(haystack);
  return normalizeText(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w) || hay.includes(stemWord(w)));
}

async function ratingFor(db: Db, professionalUserId: number) {
  // Reviews authored by suspended clients are hidden (suspended =
  // invisible), never counted toward the rating.
  const allUsers = await db.select().from(schema.users);
  const suspendedIds = new Set(allUsers.filter((u) => u.status === "suspended").map((u) => u.id));
  const rows = (
    await db
      .select()
      .from(schema.reviews)
      .where(eq(schema.reviews.professionalId, professionalUserId))
  ).filter((r) => !suspendedIds.has(r.clientId));
  if (rows.length === 0) return { rating: null as number | null, reviewCount: 0 };
  const avg =
    rows.reduce(
      (a, r) => a + (r.quality + r.communication + r.professionalism + r.punctuality) / 4,
      0,
    ) / rows.length;
  return { rating: Math.round(avg * 10) / 10, reviewCount: rows.length };
}

/** Blob keys stored on a review row (JSON array) → public URLs.
 * Corrupt or legacy values degrade to no photos instead of breaking. */
async function reviewImageUrls(ctx: Ctx, raw: string): Promise<string[]> {
  let keys: unknown;
  try {
    keys = JSON.parse(raw || "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(keys)) return [];
  const urls: string[] = [];
  for (const k of keys.slice(0, 3)) {
    if (typeof k === "string" && k) urls.push(await blobUrl(ctx, k));
  }
  return urls.filter(Boolean);
}

/** Per-service review stats for one professional: reviews joined
 * through their contract's service link, so each published service
 * carries its own live rating and review count. Contracts without a
 * service link (proposal-based or pre-link hires) count only toward
 * the professional's overall rating, never invented per service. */
async function serviceReviewStats(db: Db, professionalUserId: number) {
  const allUsers = await db.select().from(schema.users);
  const suspendedIds = new Set(allUsers.filter((u) => u.status === "suspended").map((u) => u.id));
  const revs = (
    await db
      .select()
      .from(schema.reviews)
      .where(eq(schema.reviews.professionalId, professionalUserId))
  ).filter((r) => !suspendedIds.has(r.clientId));
  const byService = new Map<number, { sum: number; count: number }>();
  for (const r of revs) {
    const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, r.contractId)).limit(1))[0];
    if (!c?.serviceId) continue;
    const cur = byService.get(c.serviceId) ?? { sum: 0, count: 0 };
    cur.sum += (r.quality + r.communication + r.professionalism + r.punctuality) / 4;
    cur.count += 1;
    byService.set(c.serviceId, cur);
  }
  return [...byService.entries()].map(([serviceId, v]) => ({
    serviceId,
    rating: Math.round((v.sum / v.count) * 10) / 10,
    reviewCount: v.count,
  }));
}

const userShape = z.object({
  id: z.number(),
  name: z.string(),
  email: z.string(),
  phone: z.string(),
  accountType: z.string(),
  location: z.string(),
  status: z.string(),
  emailVerified: z.boolean(),
  phoneVerified: z.boolean(),
  themePref: z.string(),
  langPref: z.string(),
  avatarUrl: z.string(),
  walletBalanceMxn: z.number(),
  mustChangePassword: z.boolean(),
  isSuperAdmin: z.boolean(),
  // False only for genuinely new accounts that have not yet taken the
  // guided AI tour; the client offers the tour exactly while this is
  // false and calls markTourDone when it ends.
  tourDone: z.boolean(),
  createdAt: z.string(),
});

/** Resolves an owned blob key to a renderable URL ("" when none). */
async function blobUrl(ctx: Ctx, key: string): Promise<string> {
  if (!key) return "";
  try {
    return await ctx.blobs.getUrl(key);
  } catch {
    return "";
  }
}

function toUser(u: typeof schema.users.$inferSelect, avatarUrl = "") {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone,
    accountType: u.accountType,
    location: u.location,
    status: u.status,
    emailVerified: u.emailVerified,
    phoneVerified: u.phoneVerified,
    themePref: u.themePref,
    langPref: u.langPref,
    avatarUrl,
    walletBalanceMxn: u.walletBalanceMxn,
    mustChangePassword: u.mustChangePassword,
    isSuperAdmin: u.isSuperAdmin,
    tourDone: u.tourCompletedAt !== null,
    createdAt: u.createdAt.toISOString(),
  };
}

const profileShape = z.object({
  id: z.number(),
  userId: z.number(),
  ownerName: z.string(),
  businessName: z.string(),
  headline: z.string(),
  category: z.string(),
  specialties: z.array(z.string()),
  bio: z.string(),
  location: z.string(),
  country: z.string(),
  officeAddress: z.string(),
  mapsUrl: z.string(),
  weeklyHours: z.array(z.object({ day: z.number(), open: z.boolean(), from: z.string(), to: z.string() })),
  modality: z.string(),
  priceFrom: z.number(),
  yearsExperience: z.number(),
  availableToday: z.boolean(),
  availabilityStatus: z.string(),
  responseTime: z.string(),
  identityVerified: z.boolean(),
  credentialsReviewed: z.boolean(),
  emailVerified: z.boolean(),
  phoneVerified: z.boolean(),
  isCompany: z.boolean(),
  socialLinks: z.string(),
  avatarUrl: z.string(),
  bannerUrl: z.string(),
  isVip: z.boolean(),
  // Triple-verification level: "" (none) | "cedula" | "habilidad" |
  // "experto" (cédula + skill test) | "pro" (triple proof + real
  // performance, or KYVA ADMIN curation). Computed from real rows.
  skillLevel: z.string(),
  isPro: z.boolean(),
  skillTestPassed: z.boolean(),
  completedContracts: z.number(),
  // Real directory counts, from the database — never invented:
  // published success stories, and active projects (contracts in
  // paid / in_progress / delivered with this professional).
  successStoriesCount: z.number(),
  activeProjectsCount: z.number(),
  rating: z.number().nullable(),
  reviewCount: z.number(),
  serviceCount: z.number(),
});

type ProfileRow = typeof schema.profiles.$inferSelect;

/** Real completed contracts of a professional (status completed only). */
async function completedContractsCount(db: Db, professionalUserId: number): Promise<number> {
  const rows = await db
    .select({ id: schema.contracts.id, clientId: schema.contracts.clientId })
    .from(schema.contracts)
    .where(and(eq(schema.contracts.professionalId, professionalUserId), eq(schema.contracts.status, "completed")));
  if (rows.length === 0) return 0;
  const clients = await db.select().from(schema.users).where(inArray(schema.users.id, rows.map((r) => r.clientId)));
  const suspendedIds = new Set(clients.filter((u) => u.status === "suspended").map((u) => u.id));
  const pro = (await db.select().from(schema.users).where(eq(schema.users.id, professionalUserId)).limit(1))[0];
  if (pro?.status === "suspended") return 0;
  return rows.filter((r) => !suspendedIds.has(r.clientId)).length;
}

/** Latest skill-test attempt of a user in a category (null if none). */
async function latestSkillTest(db: Db, userId: number, category: string) {
  const rows = await db
    .select()
    .from(schema.skillTests)
    .where(and(eq(schema.skillTests.userId, userId), eq(schema.skillTests.category, category)))
    .orderBy(desc(schema.skillTests.id))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * The triple-verification level, computed only from real rows:
 * cédula profesional comprobada (credentialsReviewed) + a passed skill
 * test in the profile's category + real performance (completed
 * contracts and verified ratings). KYVA PRO is the top: it requires
 * all three proofs with strong performance, or KYVA ADMIN's curation
 * flag (profiles.isPro) on a profile that at least holds the first two.
 */
function computeSkillLevel(args: {
  credentialsReviewed: boolean;
  testPassed: boolean;
  completed: number;
  rating: number | null;
  reviewCount: number;
  isPro: boolean;
}): string {
  if (args.isPro && args.credentialsReviewed && args.testPassed) return "pro";
  if (
    args.credentialsReviewed &&
    args.testPassed &&
    args.completed >= 3 &&
    args.reviewCount >= 2 &&
    (args.rating ?? 0) >= 4.5
  ) {
    return "pro";
  }
  if (args.credentialsReviewed && args.testPassed) return "experto";
  if (args.testPassed) return "habilidad";
  if (args.credentialsReviewed) return "cedula";
  return "";
}

async function toProfile(db: Db, p: ProfileRow, ctx?: Ctx) {
  const owner = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, p.userId))
    .limit(1);
  const svcs = await db
    .select()
    .from(schema.services)
    .where(and(eq(schema.services.profileId, p.id), eq(schema.services.active, true)));
  const { rating, reviewCount } = await ratingFor(db, p.userId);
  const o = owner[0];
  const avatarUrl = ctx && o ? await blobUrl(ctx, o.avatarBlobKey) : "";
  const bannerUrl = ctx ? await blobUrl(ctx, p.bannerBlobKey) : "";
  const completedContracts = await completedContractsCount(db, p.userId);
  const test = await latestSkillTest(db, p.userId, p.category);
  const skillTestPassed = test?.passed ?? false;
  // Directory counts, computed from real rows only. A suspended
  // professional shows zeros everywhere (their work is invisible
  // while suspended, like their rating).
  const suspendedPro = o?.status === "suspended";
  const successStoriesCount = suspendedPro
    ? 0
    : (await db.select({ id: schema.successStories.id }).from(schema.successStories).where(and(eq(schema.successStories.userId, p.userId), eq(schema.successStories.status, "published")))).length;
  const activeProjectsCount = suspendedPro
    ? 0
    : (await db.select({ id: schema.contracts.id }).from(schema.contracts).where(and(eq(schema.contracts.professionalId, p.userId), inArray(schema.contracts.status, ["paid", "in_progress", "delivered"])))).length;
  const skillLevel = computeSkillLevel({
    credentialsReviewed: p.credentialsReviewed,
    testPassed: skillTestPassed,
    completed: completedContracts,
    rating,
    reviewCount,
    isPro: p.isPro,
  });
  return {
    id: p.id,
    userId: p.userId,
    ownerName: o?.name ?? "",
    businessName: p.businessName,
    headline: p.headline,
    category: p.category,
    specialties: p.specialties ? p.specialties.split(",").map((s) => s.trim()).filter(Boolean) : [],
    bio: p.bio,
    location: p.location,
    country: p.country,
    officeAddress: p.officeAddress,
    mapsUrl: p.mapsUrl,
    weeklyHours: parseWeeklyHours(p.weeklyHours),
    modality: p.modality,
    priceFrom: p.priceFrom,
    yearsExperience: p.yearsExperience,
    availableToday: p.availableToday,
    availabilityStatus: p.availabilityStatus,
    responseTime: p.responseTime,
    identityVerified: p.identityVerified,
    credentialsReviewed: p.credentialsReviewed,
    emailVerified: o?.emailVerified ?? false,
    phoneVerified: o?.phoneVerified ?? false,
    isCompany: o?.accountType === "company",
    socialLinks: p.socialLinks,
    avatarUrl,
    bannerUrl,
    isVip: p.isVip,
    skillLevel,
    isPro: skillLevel === "pro",
    skillTestPassed,
    completedContracts,
    successStoriesCount,
    activeProjectsCount,
    rating,
    reviewCount,
    serviceCount: svcs.length,
  };
}

// ---------- seed: taxonomy + starter catalog (seeded once) ----------

// The full KYVA taxonomy: every branch where an asesoría or a
// contract can exist, each with its subcategory list. Subcategories
// feed the Explore filter, the profile specialty suggestions and
// the publish-request specialty picker. The seed is per-slug
// insert-missing (plus a subcategory backfill), so categories added
// here reach databases that were seeded with an earlier, shorter
// list — the catalog grows without ever duplicating or renaming a
// category a profile already uses.
const CATEGORIES: Array<[string, string, string, string, string[]]> = [
  ["Legal", "legal", "Abogados y asesoría jurídica", "scale", ["Derecho familiar", "Divorcio y pensión alimenticia", "Contratos", "Derecho laboral", "Derecho mercantil", "Arrendamiento e inmobiliario", "Derecho penal", "Trámites y notaría", "Propiedad intelectual", "Migración"]],
  ["Salud y psicología", "salud-psicologia", "Psicólogos, médicos y terapeutas", "heart", ["Ansiedad", "Depresión", "Terapia de pareja", "Psicología infantil", "Terapia familiar", "Medicina general", "Nutrición", "Fisioterapia", "Psiquiatría", "Adicciones"]],
  ["Diseño", "diseno", "Diseño gráfico, UX/UI y branding", "pen", ["Identidad visual y branding", "Diseño UX/UI", "Diseño editorial", "Ilustración", "Diseño web", "Motion graphics", "Diseño de empaques", "Presentaciones"]],
  ["Tecnología", "tecnologia", "Desarrollo web, apps y soporte técnico", "code", ["Desarrollo web", "Aplicaciones móviles", "Tiendas en línea", "Soporte técnico", "Redes y servidores", "Ciberseguridad", "Automatización", "Bases de datos"]],
  ["Hogar y construcción", "hogar-construccion", "Remodelaciones, arquitectura y oficios", "home", ["Remodelaciones", "Arquitectura", "Interiorismo", "Albañilería", "Carpintería", "Herrería", "Pintura", "Impermeabilización"]],
  ["Oficios técnicos", "oficios", "Electricistas, plomeros, mecánicos y técnicos", "wrench", ["Electricidad", "Plomería", "Mecánica", "Clima y refrigeración", "Cerrajería", "Electrodomésticos", "Instalaciones de gas", "Soldadura"]],
  ["Finanzas y contabilidad", "finanzas", "Contadores, fiscalistas y asesores", "calculator", ["Impuestos y SAT", "Nómina", "Facturación CFDI", "Auditoría", "Asesoría financiera", "Crédito y financiamiento", "Seguros", "Contabilidad de negocios"]],
  ["Marketing", "marketing", "Agencias, publicidad y redes sociales", "megaphone", ["Redes sociales", "Publicidad digital", "SEO y contenidos", "Estrategia de marca", "Email marketing", "Producción publicitaria", "Relaciones públicas", "Investigación de mercado"]],
  ["Fotografía y video", "fotografia-video", "Fotógrafos y productores audiovisuales", "camera", ["Eventos sociales", "Retrato corporativo", "Producto y e-commerce", "Video comercial", "Bodas", "Dron", "Edición de video", "Streaming y OBS"]],
  ["Educación", "educacion", "Profesores, tutores y cursos", "book", ["Matemáticas", "Idiomas", "Música", "Programación", "Regularización escolar", "Preparación de exámenes", "Cursos y talleres", "Tesis y trabajos académicos"]],
  ["Eventos", "eventos", "Organización y servicios para eventos", "party", ["Bodas", "Eventos corporativos", "Banquetes y catering", "Música y DJ", "Decoración", "Renta de mobiliario", "Coordinación", "Producción de eventos"]],
  ["Limpieza", "limpieza", "Servicios de limpieza profesional", "sparkles", ["Limpieza de hogares", "Limpieza de oficinas", "Post-construcción", "Tapicería y alfombras", "Vidrios y fachadas", "Desinfección"]],
  ["Transporte", "transporte", "Mudanzas, fletes y transporte", "truck", ["Mudanzas", "Fletes", "Mensajería", "Transporte privado", "Renta de vehículos", "Logística"]],
  ["Consultoría", "consultoria", "Consultores de negocio y estrategia", "compass", ["Estrategia de negocio", "Operaciones", "Ventas", "Transformación digital", "Franquicias", "Comercio exterior", "Calidad y procesos"]],
  ["Belleza y bienestar", "belleza", "Estilismo, spa y cuidado personal", "flower", ["Estilismo y barbería", "Maquillaje", "Uñas", "Spa y masajes", "Cuidado de la piel", "Tatuajes y piercings"]],
  ["Ingeniería", "ingenieria", "Ingenieros civiles, industriales y de software", "hardhat", ["Ingeniería civil", "Ingeniería industrial", "Ingeniería eléctrica", "Topografía", "Estructuras", "Ingeniería de software", "Energías renovables", "Peritajes"]],
  ["Bienes raíces", "bienes-raices", "Agentes, avalúos y administración de inmuebles", "building", ["Compraventa", "Rentas", "Avalúos", "Administración de inmuebles", "Asesoría hipotecaria", "Desarrollo inmobiliario"]],
  ["Mascotas", "mascotas", "Veterinaria, estética y cuidado de mascotas", "paw", ["Veterinaria", "Estética canina", "Paseos y cuidado", "Adiestramiento", "Hospedaje", "Nutrición animal"]],
  ["Deportes y fitness", "deportes-fitness", "Entrenadores, yoga y nutrición deportiva", "dumbbell", ["Entrenamiento personal", "Yoga", "Nutrición deportiva", "Clases grupales", "Rehabilitación física", "Artes marciales"]],
  ["Música y entretenimiento", "musica-entretenimiento", "Clases de música, producción y shows", "music", ["Clases de música", "Producción musical", "DJ y sonido", "Animación", "Magia y shows", "Renta de equipo de audio"]],
  ["Idiomas y traducción", "idiomas-traduccion", "Traductores e intérpretes certificados", "languages", ["Traducción de documentos", "Interpretación", "Clases de inglés", "Traducción jurada", "Localización", "Subtitulado"]],
  ["Escritura y contenido", "escritura-contenido", "Redactores, correctores y guionistas", "penline", ["Redacción", "Corrección de estilo", "Copywriting", "Guiones", "Contenido para redes", "Edición de libros"]],
  ["Gastronomía", "gastronomia", "Chefs, catering y repostería", "utensils", ["Chef privado", "Catering", "Repostería", "Cursos de cocina", "Menús y consultoría culinaria", "Food trucks"]],
  ["Cuidado de personas", "cuidado-personas", "Niñeras, enfermería y cuidado de adultos mayores", "heartshake", ["Niñeras", "Cuidado de adultos mayores", "Enfermería a domicilio", "Acompañamiento", "Cuidado postoperatorio"]],
  ["Automotriz", "automotriz", "Talleres, hojalatería y auxilio vial", "car", ["Mecánica general", "Hojalatería y pintura", "Diagnóstico eléctrico", "Llantas y suspensión", "Detallado", "Grúas y auxilio vial"]],
  ["Jardinería y exteriores", "jardineria-exteriores", "Jardineros, paisajismo y riego", "leaf", ["Diseño de jardines", "Mantenimiento", "Poda de árboles", "Sistemas de riego", "Paisajismo", "Fumigación"]],
  ["Seguridad", "seguridad", "Vigilancia, alarmas y seguridad para eventos", "shield", ["Vigilancia", "Alarmas y CCTV", "Seguridad privada", "Control de accesos", "Seguridad para eventos"]],
  ["Moda y confección", "moda-confeccion", "Sastres, diseñadores de moda y confección", "shirt", ["Confección a medida", "Sastrería", "Diseño de moda", "Arreglos y ajustes", "Bordado", "Renta de vestuario"]],
  ["Arte y artesanías", "arte-artesanias", "Artistas, artesanos y restauradores", "palette", ["Pintura y murales", "Escultura", "Artesanías", "Restauración de arte", "Grabado", "Cerámica"]],
  ["Recursos humanos", "recursos-humanos", "Reclutamiento, capacitación y clima laboral", "users", ["Reclutamiento", "Capacitación", "Clima laboral", "Headhunting", "Evaluación de personal", "Outplacement"]],
  ["Agricultura y campo", "agricultura-campo", "Asesoría agrícola, ganadería y maquinaria", "sprout", ["Asesoría agrícola", "Riego tecnificado", "Ganadería", "Maquinaria agrícola", "Certificaciones", "Huertos y cultivo"]],
  ["Gaming y streaming", "gaming-streaming", "Producción de streams, OBS y esports", "gamepad", ["Configuración de OBS", "Overlays y alertas", "Producción de streams", "Edición de clips", "Coaching de esports", "Diseño para streamers"]],
];

// ---------- seed health record (admin-visible diagnostics) ----------
// The 2026-12-07 empty-marketplace incident was diagnosed blind for
// hours because a failing seed left no trace anywhere the owner could
// see. Every seed run now records its outcome in app_settings: the
// last error (with its timestamp) on failure, and — when a run
// succeeds after a recorded failure, or for the first time — the
// success timestamp plus a real counts snapshot. KYVA ADMIN reads
// these through adminDiagnostics, next to the live counts and the
// catalog/schema checklists, so the state of the catalog is never a
// guess again. Recording is best-effort: it must never break the seed.

async function noteSeedFailure(db: Db, err: unknown): Promise<void> {
  try {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    await setSetting(db, "seed_last_error", message);
    await setSetting(db, "seed_last_error_at", new Date().toISOString());
  } catch {
    // Diagnostics never break the seed they describe.
  }
}

async function noteSeedSuccess(db: Db): Promise<void> {
  try {
    const prevError = await getSetting(db, "seed_last_error");
    const prevOk = await getSetting(db, "seed_last_ok_at");
    if (prevError === "" && prevOk !== "") return; // steady state: stay silent
    const [userRows, profileRows, catRows, reqRows] = await Promise.all([
      db.select({ id: schema.users.id }).from(schema.users),
      db.select({ id: schema.profiles.id }).from(schema.profiles),
      db.select({ id: schema.categories.id }).from(schema.categories),
      db.select({ id: schema.requests.id }).from(schema.requests),
    ]);
    await setSetting(db, "seed_last_error", "");
    await setSetting(db, "seed_last_ok_at", new Date().toISOString());
    await setSetting(
      db,
      "seed_last_counts",
      JSON.stringify({
        users: userRows.length,
        profiles: profileRows.length,
        categories: catRows.length,
        requests: reqRows.length,
      }),
    );
  } catch {
    // Diagnostics never break the seed they describe.
  }
}

async function ensureSeed(db: Db) {
  try {
    await seedCatalog(db);
    await noteSeedSuccess(db);
  } catch (err) {
    await noteSeedFailure(db, err);
    throw err;
  }
}

async function seedCatalog(db: Db) {
  // Idempotent PER SECTION, never all-or-nothing: each block checks its
  // own rows by their natural key (category slug / account email) and
  // only inserts what is missing. A first run that died halfway — a
  // cold serverless function timing out against the remote database,
  // a transient network error — therefore HEALS on the next call
  // instead of bricking the catalog forever behind an early return.
  // Per-slug insert-missing: a database seeded with an earlier,
  // shorter taxonomy gains the new categories on the next seed run
  // (and existing rows gain their subcategory list) without ever
  // duplicating a slug or renaming a category in use.
  const existingCats = await db.select().from(schema.categories);
  const catBySlug = new Map(existingCats.map((c) => [c.slug, c]));
  for (const [name, slug, blurb, icon, subs] of CATEGORIES) {
    const subJson = JSON.stringify(subs);
    const row = catBySlug.get(slug);
    if (!row) {
      await db.insert(schema.categories).values({ name, slug, blurb, icon, subcategories: subJson });
    } else if (!row.subcategories) {
      await db.update(schema.categories).set({ subcategories: subJson }).where(eq(schema.categories.id, row.id));
    }
  }
  // EVERY seeded account (starter catalog, showcase profiles and the
  // two legacy demo accounts) is seeded with the LOCKED sentinel hash:
  // they exist as marketplace content, never as sign-in credentials —
  // there is no demo access and no shared seed password anywhere.
  const mkUser = async (
    name: string,
    email: string,
    accountType: "client" | "professional" | "company" | "admin",
    location: string,
    verified = true,
    passwordHash: string = LOCKED_PASSWORD_HASH,
    mustChangePassword = false,
    username = "",
  ) => {
    const existing = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, email))
      .limit(1);
    if (existing[0]) return existing[0].id;
    const [u] = await db
      .insert(schema.users)
      .values({
        name,
        email,
        username,
        passwordHash,
        accountType,
        location,
        emailVerified: verified,
        phoneVerified: verified,
        mustChangePassword,
      })
      .returning({ id: schema.users.id });
    return u!.id;
  };

  // Legacy demo accounts: kept only as the owners of the seeded demo
  // content (the demo professional owns Dilan's practice profile). They
  // are locked — nobody can sign in with them.
  const demoClient = await mkUser("Dilan Martínez", "demo.cliente@kyva.agency", "client", "Cuauhtémoc, Ciudad de México");
  const demoPro = await mkUser("Dilan Martínez", "demo.pro@kyva.agency", "professional", "Cuauhtémoc, Ciudad de México");
  // The ADMIN account belongs to the owner alone: unique username
  // "dilan.admin", no password at all until he activates it from the
  // /admin route with his private one-time activation code.
  await mkUser("Dilan", "admin@kyva.agency", "admin", "Ciudad de México", true, LOCKED_PASSWORD_HASH, true, ADMIN_USERNAME);

  // The SUPER ADMIN (CEO) account: an admin account like the one
  // above — same locked sentinel, same forced one-time activation —
  // plus the is_super_admin flag that unlocks /ddadmin. Created (or
  // repaired: flag re-applied) idempotently on every seed run.
  const ceoId = await mkUser("Dilan", "ceo@kyva.agency", "admin", "Ciudad de México", true, LOCKED_PASSWORD_HASH, true, SUPER_ADMIN_USERNAME);
  await db.update(schema.users).set({ isSuperAdmin: true }).where(eq(schema.users.id, ceoId));

  // The ASSISTANT's super admin account (DÍA): same shape as the CEO's
  // — admin account, locked sentinel, forced one-time activation, plus
  // the is_super_admin flag that unlocks /ddadmin — with its own
  // internal email (dia@kyva.agency, never Dilan's) and its own
  // activation code (dia_admin_activation_code_hash, migration 0037).
  // Created (or repaired: flag re-applied) idempotently on every seed
  // run, exactly like the CEO account above.
  const diaId = await mkUser("DÍA", "dia@kyva.agency", "admin", "Ciudad de México", true, LOCKED_PASSWORD_HASH, true, DIA_ADMIN_USERNAME);
  await db.update(schema.users).set({ isSuperAdmin: true }).where(eq(schema.users.id, diaId));

  const periodEnd = new Date(Date.now() + 30 * 864e5);
  const ensureSub = async (userId: number, plan: "client" | "professional") => {
    const subs = await db
      .select()
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.userId, userId))
      .limit(1);
    if (subs.length > 0) return;
    await db.insert(schema.subscriptions).values({
      userId,
      plan,
      status: "active",
      currentPeriodEnd: periodEnd,
    });
  };
  await ensureSub(demoClient, "client");
  await ensureSub(demoPro, "professional");

  // The demo professional is Dilan's own practice, from his real listings.
  const demoProfiles = await db
    .select()
    .from(schema.profiles)
    .where(eq(schema.profiles.userId, demoPro))
    .limit(1);
  if (demoProfiles.length === 0) {
    const [demoProfile] = await db
      .insert(schema.profiles)
      .values({
        userId: demoPro,
        businessName: "Asesorías Dilan Martínez",
        headline: "Asesoría psicológica y legal en línea",
        category: "Salud y psicología",
        specialties: "Ansiedad, Estrés, Terapia de pareja, Asesoría legal",
        bio: "Asesorías psicológicas en línea por videollamada o llamada de voz, y asesoría legal profesional. Atención en Cuauhtémoc, Ciudad de México, y en línea para todo México.",
        location: "Cuauhtémoc, Ciudad de México",
        modality: "remoto",
        priceFrom: 350,
        yearsExperience: 3,
        availableToday: true,
        identityVerified: true,
        credentialsReviewed: false,
      })
      .returning({ id: schema.profiles.id });
    await db.insert(schema.services).values([
      {
        profileId: demoProfile!.id,
        title: "Asesoría psicológica en línea (ansiedad, depresión, pareja)",
        description: "Sesión por videollamada o llamada de voz. Primera orientación y plan de acompañamiento.",
        price: 350,
        deliveryTime: "Cita el mismo día",
      },
      {
        profileId: demoProfile!.id,
        title: "Asesoría legal y jurídica",
        description: "Consulta legal profesional: divorcio, pensión alimenticia, despido, contratos y materia mercantil. Presencial o por WhatsApp.",
        price: 450,
        deliveryTime: "Respuesta en 24 h",
      },
    ]);
  }

  // Starter catalog of professionals (platform catalog content, no reviews yet).
  const catalog: Array<{
    name: string; email: string; business: string; headline: string; category: string;
    specialties: string; bio: string; location: string; modality: "presencial" | "remoto" | "ambos";
    priceFrom: number; years: number; available: boolean; identity: boolean; credentials: boolean;
    services: Array<[string, string, number, string]>;
  }> = [
    {
      name: "Mariana Robles", email: "mariana.robles@catalogo.kyva.agency", business: "Robles & Asociados",
      headline: "Abogada familiar y de arrendamiento", category: "Legal",
      specialties: "Derecho familiar, Arrendamiento, Contratos",
      bio: "Abogada litigante con práctica en derecho familiar y arrendamiento en la Ciudad de México. Primera consulta de valoración sin costo.",
      location: "Benito Juárez, Ciudad de México", modality: "ambos", priceFrom: 800, years: 9,
      available: true, identity: true, credentials: true,
      services: [["Consulta legal de valoración", "Revisión de tu caso y ruta legal recomendada.", 800, "24 h"], ["Demanda de arrendamiento", "Gestión completa del juicio de arrendamiento.", 6500, "Según juzgado"]],
    },
    {
      name: "Jorge Cárdenas", email: "jorge.cardenas@catalogo.kyva.agency", business: "Cárdenas Digital",
      headline: "Desarrollador web — tiendas en línea y sitios corporativos", category: "Tecnología",
      specialties: "Tiendas en línea, Sitios web, Aplicaciones web",
      bio: "Desarrollo sitios y tiendas en línea rápidas, seguras y listas para vender. Trabajo 100% remoto con entregas por etapas.",
      location: "Guadalajara, Jalisco", modality: "remoto", priceFrom: 4500, years: 7,
      available: true, identity: true, credentials: false,
      services: [["Tienda en línea completa", "Catálogo, pagos y envíos configurados.", 12000, "3 semanas"], ["Sitio web corporativo", "Diseño y desarrollo de sitio institucional.", 6500, "2 semanas"]],
    },
    {
      name: "Lucía Ferrer", email: "lucia.ferrer@catalogo.kyva.agency", business: "Estudio Ferrer",
      headline: "Diseñadora gráfica y de marca", category: "Diseño",
      specialties: "Identidad visual, Branding, Diseño editorial",
      bio: "Identidades visuales con criterio editorial: logotipo, sistema gráfico y manual de marca para negocios que quieren verse serios.",
      location: "Monterrey, Nuevo León", modality: "remoto", priceFrom: 2500, years: 6,
      available: false, identity: true, credentials: false,
      services: [["Identidad visual completa", "Logotipo, paleta, tipografía y manual de uso.", 8500, "2 semanas"]],
    },
    {
      name: "Andrés Molina", email: "andres.molina@catalogo.kyva.agency", business: "Taller Molina",
      headline: "Electricista certificado — instalaciones y fallas", category: "Oficios técnicos",
      specialties: "Instalaciones eléctricas, Tableros, Fallas y cortos",
      bio: "Electricista con 12 años de experiencia en vivienda y comercio. Diagnóstico a domicilio y trabajo garantizado por escrito.",
      location: "Ecatepec, Estado de México", modality: "presencial", priceFrom: 450, years: 12,
      available: true, identity: true, credentials: true,
      services: [["Diagnóstico y reparación de falla", "Visita, diagnóstico y reparación menor incluida.", 650, "El mismo día"]],
    },
    {
      name: "Valeria Sosa", email: "valeria.sosa@catalogo.kyva.agency", business: "Sosa Contadores",
      headline: "Contadora — impuestos y nómina para PyMEs", category: "Finanzas y contabilidad",
      specialties: "Impuestos, Nómina, Facturación",
      bio: "Contabilidad mensual para PyMEs y personas físicas con actividad empresarial. Declaraciones, nómina y facturación al día.",
      location: "Puebla, Puebla", modality: "ambos", priceFrom: 1200, years: 8,
      available: true, identity: true, credentials: true,
      services: [["Contabilidad mensual PyME", "Declaraciones, nómina y reportes mensuales.", 1800, "Mensual"]],
    },
    {
      name: "Rodrigo Paz", email: "rodrigo.paz@catalogo.kyva.agency", business: "Paz Arquitectura",
      headline: "Arquitecto — remodelación de vivienda", category: "Hogar y construcción",
      specialties: "Remodelación, Proyectos ejecutivos, Interiorismo",
      bio: "Proyecto y supervisión de remodelaciones de vivienda. Anteproyecto con presupuesto cerrado antes de construir.",
      location: "Querétaro, Querétaro", modality: "presencial", priceFrom: 3500, years: 11,
      available: false, identity: true, credentials: true,
      services: [["Anteproyecto de remodelación", "Levantamiento, propuesta y presupuesto cerrado.", 4500, "10 días"]],
    },
    {
      name: "Camila Duarte", email: "camila.duarte@catalogo.kyva.agency", business: "Duarte Foto",
      headline: "Fotógrafa de eventos y retrato corporativo", category: "Fotografía y video",
      specialties: "Eventos sociales, Retrato corporativo, Producto",
      bio: "Cobertura fotográfica de eventos y retrato corporativo con entrega digital en alta resolución en 72 horas.",
      location: "Ciudad de México", modality: "presencial", priceFrom: 2800, years: 5,
      available: true, identity: false, credentials: false,
      services: [["Cobertura de evento (4 h)", "Fotografía ilimitada y galería digital editada.", 4200, "Entrega en 72 h"]],
    },
    {
      name: "Fernanda Ibarra", email: "fernanda.ibarra@catalogo.kyva.agency", business: "Ibarra Marketing",
      headline: "Agencia de marketing digital para negocios locales", category: "Marketing",
      specialties: "Redes sociales, Publicidad digital, Contenido",
      bio: "Estrategia y contenido mensual para negocios locales: calendario, diseño, pauta y reportes claros de resultados.",
      location: "Mérida, Yucatán", modality: "remoto", priceFrom: 3900, years: 6,
      available: true, identity: true, credentials: false,
      services: [["Gestión mensual de redes", "Contenido, diseño y pauta básica incluidos.", 5500, "Mensual"]],
    },
  ];

  for (const c of catalog) {
    // Keyed by PROFILE, not by account — the exact hole the first
    // repair missed: an interrupted seed run can leave the catalog
    // ACCOUNT in place with no profile behind it (user inserted, the
    // function died before the profile insert), and keying the skip
    // on the account made that state permanent: the marketplace
    // stayed empty forever while every record claimed success. An
    // account that already owns a profile is never duplicated or
    // overwritten; an account without one gets exactly its profile
    // and services created.
    const uid = await mkUser(c.name, c.email, "professional", c.location);
    const owned = await db
      .select()
      .from(schema.profiles)
      .where(eq(schema.profiles.userId, uid))
      .limit(1);
    if (owned.length > 0) continue;
    const [p] = await db
      .insert(schema.profiles)
      .values({
        userId: uid,
        businessName: c.business,
        headline: c.headline,
        category: c.category,
        specialties: c.specialties,
        bio: c.bio,
        location: c.location,
        modality: c.modality,
        priceFrom: c.priceFrom,
        yearsExperience: c.years,
        availableToday: c.available,
        identityVerified: c.identity,
        credentialsReviewed: c.credentials,
      })
      .returning({ id: schema.profiles.id });
    for (const [title, description, price, deliveryTime] of c.services) {
      await db.insert(schema.services).values({ profileId: p!.id, title, description, price, deliveryTime });
    }
  }

  // Starter open requests from catalog clients (demand side of the catalog).
  const reqClients: Array<[string, string]> = [
    ["Paola Mendieta", "paola.mendieta@catalogo.kyva.agency"],
    ["Héctor Luna", "hector.luna@catalogo.kyva.agency"],
    ["Sofía Navarro", "sofia.navarro@catalogo.kyva.agency"],
  ];
  const clientIds: number[] = [];
  for (const [n, e] of reqClients) clientIds.push(await mkUser(n, e, "client", "Ciudad de México"));
  // Starter requests are seeded only when those catalog clients have
  // none yet — a re-run never duplicates them, and real client
  // requests (from other accounts) never block the seed.
  const seededReqs = await db
    .select()
    .from(schema.requests)
    .where(inArray(schema.requests.clientId, clientIds))
    .limit(1);
  if (seededReqs.length > 0) return;
  const starterRequests: Array<[number, string, string, string, string, number, string, "presencial" | "remoto" | "ambos", "baja" | "media" | "alta"]> = [
    [0, "Necesito un abogado de arrendamiento: conflicto con mi arrendador", "Legal", "Arrendamiento", "Mi arrendador se niega a devolver el depósito y amenaza con cambiar la cerradura. Necesito asesoría y, si procede, iniciar el juicio de arrendamiento.", 3000, "Benito Juárez, Ciudad de México", "ambos", "alta"],
    [1, "Tienda en línea para mi negocio de repostería", "Tecnología", "Tiendas en línea", "Vendo pasteles por encargo y quiero una tienda en línea con pagos y agenda de entregas en Guadalajara.", 10000, "Guadalajara, Jalisco", "remoto", "media"],
    [2, "Remodelación de cocina en casa de dos plantas", "Hogar y construcción", "Remodelación", "Busco arquitecto o contratista para remodelar una cocina de 12 m²: demolición, instalaciones, mobiliario y acabados.", 85000, "Querétaro, Querétaro", "presencial", "media"],
    [0, "Sesiones de terapia para manejo de ansiedad", "Salud y psicología", "Ansiedad", "Busco psicólogo o psicóloga para sesiones semanales por videollamada, con experiencia en ansiedad.", 0, "En línea", "remoto", "media"],
    [1, "Fotógrafo para boda civil, 60 invitados", "Fotografía y video", "Eventos sociales", "Cobertura de ceremonia y recepción, aproximadamente 5 horas, en la Ciudad de México.", 6000, "Coyoacán, Ciudad de México", "presencial", "baja"],
  ];
  for (const [ci, title, category, specialty, description, budget, location, modality, urgency] of starterRequests) {
    await db.insert(schema.requests).values({
      clientId: clientIds[ci]!,
      title,
      category,
      specialty,
      description,
      budget,
      location,
      modality,
      urgency,
    });
  }
}

// ---------- owner-requested showcase profiles (seeded once, idempotent) ----------
// The owner named three professionals to feature so the marketplace
// does not open empty in their categories: Denisse Figueroa Díaz
// (psicología), Araceli Martínez (abogada) and Néstor Dilan Durán
// Martínez (diseño y desarrollo). Per the owner's own statement they
// hold a cédula profesional, so — exactly like the starter catalog
// entries the owner approved before them — their profiles carry
// credentialsReviewed from the seed. This does NOT touch the cédula
// rule for real sign-ups: a provider who registers in the app still
// only becomes KYVA VERIFIED by uploading their cédula and getting
// KYVA ADMIN's approval (enforced in submitVerification /
// adminReviewVerification). Keyed by email + owned profile: existing
// profiles are never overwritten, so owner edits in production
// survive re-runs, and an account left profile-less by an interrupted
// run is repaired instead of skipped.

const SHOWCASE_PROFILES: Array<{
  name: string; email: string; business: string; headline: string; category: string;
  specialties: string; bio: string; location: string; modality: "presencial" | "remoto" | "ambos";
  priceFrom: number; years: number;
  services: Array<[string, string, number, string]>;
}> = [
  {
    name: "Denisse Figueroa Díaz", email: "denisse.figueroa@catalogo.kyva.agency",
    business: "Psicología Denisse Figueroa",
    headline: "Psicóloga — ansiedad, depresión y terapia de pareja",
    category: "Salud y psicología",
    specialties: "Ansiedad, Depresión, Terapia de pareja, Estrés, Autoestima",
    bio: "Psicóloga con cédula profesional. Acompañamiento terapéutico en línea por videollamada y presencial: ansiedad, depresión, estrés, autoestima y terapia de pareja, con un plan de trabajo claro desde la primera sesión.",
    location: "Cuauhtémoc, Ciudad de México", modality: "ambos", priceFrom: 350, years: 6,
    services: [
      ["Sesión de terapia psicológica en línea", "Sesión individual por videollamada o llamada de voz: valoración, orientación y plan de acompañamiento.", 350, "Cita el mismo día"],
      ["Terapia de pareja", "Sesión para parejas por videollamada: comunicación, acuerdos y seguimiento entre sesiones.", 500, "Cita en 24 h"],
    ],
  },
  {
    name: "Araceli Martínez", email: "araceli.martinez@catalogo.kyva.agency",
    business: "Martínez Legal",
    headline: "Abogada — derecho familiar, civil y mercantil",
    category: "Legal",
    specialties: "Derecho familiar, Divorcio, Pensión alimenticia, Contratos, Despido",
    bio: "Abogada con cédula profesional. Asesoría legal clara y directa en materia familiar, civil y mercantil: divorcio, pensión alimenticia, contratos, despido y conflictos entre particulares, presencial o por WhatsApp.",
    location: "Benito Juárez, Ciudad de México", modality: "ambos", priceFrom: 450, years: 10,
    services: [
      ["Asesoría legal y jurídica", "Consulta profesional sobre tu caso: qué procede, qué documentos necesitas y cuál es la ruta recomendada.", 450, "Respuesta en 24 h"],
      ["Revisión y elaboración de contratos", "Revisión de contratos civiles y mercantiles con observaciones por escrito y ajustes incluidos.", 1200, "48 h"],
    ],
  },
  {
    name: "Néstor Dilan Durán Martínez", email: "nestor.duran@catalogo.kyva.agency",
    business: "Durán Studio",
    headline: "Diseñador y desarrollador web — marcas y sitios que venden",
    category: "Diseño",
    specialties: "Identidad visual, Desarrollo web, UX/UI, Tiendas en línea",
    bio: "Diseñador y desarrollador con cédula profesional. Identidad visual, sitios web y tiendas en línea con diseño editorial y código limpio: del concepto al sitio publicado, con entregas por etapas y trabajo 100% remoto.",
    location: "Ciudad de México", modality: "remoto", priceFrom: 2500, years: 5,
    services: [
      ["Identidad visual para tu negocio", "Logotipo, paleta, tipografía y guía de uso para que tu marca se vea profesional en todos lados.", 3500, "1 semana"],
      ["Sitio web profesional", "Diseño y desarrollo de sitio web rápido y responsive, listo para recibir clientes.", 6500, "2 semanas"],
    ],
  },
];

async function ensureShowcaseProfiles(db: Db): Promise<{ created: number; present: number }> {
  try {
    return await seedShowcaseProfiles(db);
  } catch (err) {
    await noteSeedFailure(db, err);
    throw err;
  }
}

async function seedShowcaseProfiles(db: Db): Promise<{ created: number; present: number }> {
  let created = 0;
  for (const s of SHOWCASE_PROFILES) {
    const existing = await db.select().from(schema.users).where(eq(schema.users.email, s.email)).limit(1);
    let uid: number;
    if (existing.length > 0) {
      // Same repair rule as the starter catalog: an existing account
      // is only skipped when it actually owns its profile. An account
      // orphaned by an interrupted seed run gets its profile created
      // here — the account row itself is never touched.
      uid = existing[0]!.id;
      const owned = await db
        .select()
        .from(schema.profiles)
        .where(eq(schema.profiles.userId, uid))
        .limit(1);
      if (owned.length > 0) continue;
    } else {
      const [u] = await db
        .insert(schema.users)
        .values({
          name: s.name,
          email: s.email,
          // Locked sentinel: showcase profiles are marketplace content,
          // not sign-in accounts — nobody can log in as them.
          passwordHash: LOCKED_PASSWORD_HASH,
          accountType: "professional",
          location: s.location,
          emailVerified: true,
          phoneVerified: true,
        })
        .returning({ id: schema.users.id });
      uid = u!.id;
    }
    const [p] = await db
      .insert(schema.profiles)
      .values({
        userId: uid,
        businessName: s.business,
        headline: s.headline,
        category: s.category,
        specialties: s.specialties,
        bio: s.bio,
        location: s.location,
        modality: s.modality,
        priceFrom: s.priceFrom,
        yearsExperience: s.years,
        availableToday: true,
        identityVerified: true,
        credentialsReviewed: true,
      })
      .returning({ id: schema.profiles.id });
    for (const [title, description, price, deliveryTime] of s.services) {
      await db.insert(schema.services).values({ profileId: p!.id, title, description, price, deliveryTime });
    }
    created++;
  }
  return { created, present: SHOWCASE_PROFILES.length };
}

/**
 * The full catalog bootstrap — taxonomy, starter catalog, showcase
 * profiles, locked KYVA ADMIN account — as ONE idempotent operation.
 * Exported for the production runtime adapter (api/_lib/runtime.ts),
 * which runs it automatically on first use of the production database
 * (right after applying the migrations), so a fresh production
 * database is fully seeded by the very first action call of any kind,
 * with no manual step and no duplicate rows on re-runs.
 */
export async function ensureCatalogSeed(db: Db): Promise<void> {
  await ensureSeed(db);
  await ensureShowcaseProfiles(db);
}

// ---------- shared shapes ----------

const categoryShape = z.object({
  id: z.number(),
  name: z.string(),
  slug: z.string(),
  blurb: z.string(),
  icon: z.string(),
  subcategories: z.array(z.string()),
  professionalCount: z.number(),
  requestCount: z.number(),
});

/** Parses a category's stored subcategory JSON; corrupt or legacy
 * values degrade to an empty list instead of breaking reads. */
function parseSubcategories(raw: string): string[] {
  try {
    const v = JSON.parse(raw || "[]") as unknown;
    if (!Array.isArray(v)) return [];
    return v.filter((s): s is string => typeof s === "string" && s.trim() !== "").slice(0, 16);
  } catch {
    return [];
  }
}

type WeeklyHour = { day: number; open: boolean; from: string; to: string };

/** Parses a profile's stored KYVA AGENDA weekly-hours JSON into a
 * clean 7-day list (day 0 = Sunday … 6 = Saturday). Empty/corrupt =
 * no schedule published. */
function parseWeeklyHours(raw: string): WeeklyHour[] {
  try {
    const v = JSON.parse(raw || "[]") as unknown;
    if (!Array.isArray(v)) return [];
    const out: WeeklyHour[] = [];
    for (const e of v) {
      if (!e || typeof e !== "object") continue;
      const r = e as Record<string, unknown>;
      const day = typeof r.day === "number" ? r.day : -1;
      if (day < 0 || day > 6) continue;
      const from = typeof r.from === "string" && /^\d{2}:\d{2}$/.test(r.from) ? r.from : "09:00";
      const to = typeof r.to === "string" && /^\d{2}:\d{2}$/.test(r.to) ? r.to : "18:00";
      out.push({ day, open: r.open === true, from, to });
    }
    return out.sort((a, b) => a.day - b.day);
  } catch {
    return [];
  }
}

/**
 * True when a URL is a Google Maps link a location card may carry:
 * an https URL on google.com/maps, maps.google.com,
 * maps.app.goo.gl or goo.gl/maps. Anything else is rejected, so a
 * location card can never become a phishing shortcut.
 */
function isGoogleMapsUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (host === "maps.app.goo.gl") return true;
    if (host === "goo.gl") return u.pathname.startsWith("/maps");
    if (host === "maps.google.com") return true;
    if (host === "www.google.com" || host === "google.com") return u.pathname.startsWith("/maps");
    return false;
  } catch {
    return false;
  }
}

const tierShape = z.object({
  name: z.string().trim().min(1).max(60),
  price: z.number().int().min(0).max(10000000),
  deliveryTime: z.string().trim().max(80),
  features: z.string().trim().max(400),
});
const extraShape = z.object({
  name: z.string().trim().min(1).max(80),
  price: z.number().int().min(0).max(10000000),
});

const serviceShape = z.object({
  id: z.number(),
  profileId: z.number(),
  title: z.string(),
  description: z.string(),
  price: z.number(),
  billingType: z.string(),
  deliveryTime: z.string(),
  active: z.boolean(),
  tiers: z.array(tierShape),
  extras: z.array(extraShape),
});

type ServiceTier = z.infer<typeof tierShape>;
type ServiceExtra = z.infer<typeof extraShape>;

/** Parses the JSON tiers/extras stored on a service row; corrupt or
 * legacy values degrade to empty arrays instead of breaking reads. */
function parseTiers(raw: string): ServiceTier[] {
  try {
    const v = JSON.parse(raw || "[]") as unknown;
    if (!Array.isArray(v)) return [];
    return v
      .filter((t): t is ServiceTier => !!t && typeof t === "object")
      .map((t) => ({
        name: String(t.name ?? "").slice(0, 60) || "Paquete",
        price: Math.max(0, Math.round(Number(t.price) || 0)),
        deliveryTime: String(t.deliveryTime ?? "").slice(0, 80),
        features: String(t.features ?? "").slice(0, 400),
      }))
      .slice(0, 3);
  } catch {
    return [];
  }
}

function parseExtras(raw: string): ServiceExtra[] {
  try {
    const v = JSON.parse(raw || "[]") as unknown;
    if (!Array.isArray(v)) return [];
    return v
      .filter((t): t is ServiceExtra => !!t && typeof t === "object")
      .map((t) => ({
        name: String(t.name ?? "").slice(0, 80) || "Extra",
        price: Math.max(0, Math.round(Number(t.price) || 0)),
      }))
      .slice(0, 6);
  } catch {
    return [];
  }
}

type ServiceRow = typeof schema.services.$inferSelect;

function toService(s: ServiceRow) {
  return {
    id: s.id,
    profileId: s.profileId,
    title: s.title,
    description: s.description,
    price: s.price,
    billingType: s.billingType,
    deliveryTime: s.deliveryTime,
    active: s.active,
    tiers: parseTiers(s.tiers),
    extras: parseExtras(s.extras),
  };
}

// ---------- Contratos por hora: semanas y montos ----------
// La semana de un registro va de lunes a domingo (UTC, determinista
// en cualquier dispositivo). El importe de unas horas se calcula
// siempre en el servidor: tarifa × segundos / 3600, redondeado.

function weekStartOf(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const offset = (d.getUTCDay() + 6) % 7; // lunes = 0
  d.setUTCDate(d.getUTCDate() - offset);
  return d.toISOString().slice(0, 10);
}

function weekEndOf(weekStart: string): string {
  const d = new Date(`${weekStart}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 6);
  return d.toISOString().slice(0, 10);
}

function hourlyAmountMxn(rateMxn: number, seconds: number): number {
  return Math.round((rateMxn * seconds) / 3600);
}

type TimeEntryRow = typeof schema.timeEntries.$inferSelect;
type WeeklyLogRow = typeof schema.weeklyLogs.$inferSelect;

function toTimeEntry(e: TimeEntryRow) {
  return {
    id: e.id,
    contractId: e.contractId,
    startedAt: e.startedAt.toISOString(),
    endedAt: e.endedAt ? e.endedAt.toISOString() : "",
    durationSec: e.durationSec,
    note: e.note,
    source: e.source,
    weeklyLogId: e.weeklyLogId ?? 0,
    weekStart: weekStartOf(e.startedAt),
    running: e.endedAt === null,
  };
}

function toWeeklyLog(l: WeeklyLogRow) {
  return {
    id: l.id,
    contractId: l.contractId,
    weekStart: l.weekStart,
    weekEnd: l.weekEnd,
    totalSeconds: l.totalSeconds,
    totalAmountMxn: l.totalAmountMxn,
    hourlyRateMxn: l.hourlyRateMxn,
    status: l.status,
    clientNote: l.clientNote,
    paymentId: l.paymentId ?? 0,
    submittedAt: l.submittedAt.toISOString(),
    reviewedAt: l.reviewedAt ? l.reviewedAt.toISOString() : "",
    paidAt: l.paidAt ? l.paidAt.toISOString() : "",
  };
}

const requestShape = z.object({
  id: z.number(),
  clientId: z.number(),
  clientName: z.string(),
  title: z.string(),
  category: z.string(),
  specialty: z.string(),
  description: z.string(),
  budget: z.number(),
  location: z.string(),
  country: z.string(),
  modality: z.string(),
  urgency: z.string(),
  desiredDate: z.string(),
  status: z.string(),
  proposalCount: z.number(),
  // True when the requesting client is suspended (their request is
  // hidden from everyone but the owner and KYVA ADMIN).
  clientSuspended: z.boolean(),
  createdAt: z.string(),
});

type RequestRow = typeof schema.requests.$inferSelect;

async function toRequest(db: Db, r: RequestRow) {
  const client = await db.select().from(schema.users).where(eq(schema.users.id, r.clientId)).limit(1);
  const props = await db.select().from(schema.proposals).where(eq(schema.proposals.requestId, r.id));
  // proposalCount counts LIVE proposals only: a suspended
  // professional's proposal is still listed (flagged) for the owner,
  // but it never counts as an available offer.
  const propUsers = props.length > 0
    ? await db.select().from(schema.users).where(inArray(schema.users.id, props.map((p) => p.professionalId)))
    : [];
  const suspendedPros = new Set(propUsers.filter((u) => u.status === "suspended").map((u) => u.id));
  return {
    id: r.id,
    clientId: r.clientId,
    clientName: client[0]?.name ?? "",
    title: r.title,
    category: r.category,
    specialty: r.specialty,
    description: r.description,
    budget: r.budget,
    location: r.location,
    country: r.country,
    modality: r.modality,
    urgency: r.urgency,
    desiredDate: r.desiredDate,
    status: r.status,
    proposalCount: props.filter((p) => !suspendedPros.has(p.professionalId)).length,
    clientSuspended: client[0]?.status === "suspended",
    createdAt: r.createdAt.toISOString(),
  };
}

const proposalShape = z.object({
  id: z.number(),
  requestId: z.number(),
  professionalId: z.number(),
  professionalName: z.string(),
  // Public profile id of the professional (0 when the profile was
  // removed): the requester opens it from the proposal card with
  // "Ver perfil" instead of guessing from the name.
  profileId: z.number(),
  serviceName: z.string(),
  description: z.string(),
  scope: z.string(),
  price: z.number(),
  deliveryTime: z.string(),
  deliverables: z.string(),
  terms: z.string(),
  status: z.string(),
  // True when the proposing professional is suspended: the proposal
  // can be rejected but never accepted or changed.
  professionalSuspended: z.boolean(),
  // PDF extra del profesional (migración 0043): "" when the proposal
  // carries none. pdfUrl is the download link (blob URL).
  pdfUrl: z.string(),
  pdfFileName: z.string(),
  pdfSizeBytes: z.number(),
  createdAt: z.string(),
});

type ProposalRow = typeof schema.proposals.$inferSelect;

async function toProposal(db: Db, p: ProposalRow, ctx?: Ctx) {
  const pro = await db.select().from(schema.users).where(eq(schema.users.id, p.professionalId)).limit(1);
  const profRows = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, p.professionalId)).limit(1);
  return {
    id: p.id,
    requestId: p.requestId,
    professionalId: p.professionalId,
    professionalName: pro[0]?.name ?? "",
    profileId: profRows[0]?.id ?? 0,
    serviceName: p.serviceName,
    description: p.description,
    scope: p.scope,
    price: p.price,
    deliveryTime: p.deliveryTime,
    deliverables: p.deliverables,
    terms: p.terms,
    status: p.status,
    professionalSuspended: pro[0]?.status === "suspended",
    pdfUrl: p.pdfBlobKey && ctx ? await blobUrl(ctx, p.pdfBlobKey) : "",
    pdfFileName: p.pdfFileName ?? "",
    pdfSizeBytes: p.pdfSizeBytes ?? 0,
    createdAt: p.createdAt.toISOString(),
  };
}

// ---------- request attachments (0043) ----------

const attachmentShape = z.object({
  id: z.number(),
  requestId: z.number(),
  kind: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number(),
  url: z.string(),
});

type RequestAttachmentRow = typeof schema.requestAttachments.$inferSelect;

async function toAttachment(ctx: Ctx, a: RequestAttachmentRow) {
  return {
    id: a.id,
    requestId: a.requestId,
    kind: a.kind,
    fileName: a.fileName,
    mimeType: a.mimeType,
    sizeBytes: a.sizeBytes,
    url: await blobUrl(ctx, a.blobKey),
  };
}

/** File name for image/video uploads: same hygiene as document names — no paths, no control chars, max 120. */
function sanitizeUploadFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop()?.trim() ?? "";
  if (!base || base.length > 120 || base === "." || base === ".." || /[\u0000-\u001f]/.test(base)) {
    throw new Error("El nombre del archivo no es válido.");
  }
  return base;
}

const MAX_REQUEST_ATTACHMENTS = 5;

const subscriptionShape = z.object({
  id: z.number(),
  plan: z.string(),
  status: z.string(),
  priceMxn: z.number(),
  startedAt: z.string(),
  currentPeriodEnd: z.string(),
});

function toSub(s: typeof schema.subscriptions.$inferSelect) {
  return {
    id: s.id,
    plan: s.plan,
    status: s.status,
    priceMxn: s.priceMxn,
    startedAt: s.startedAt.toISOString(),
    currentPeriodEnd: s.currentPeriodEnd.toISOString(),
  };
}

const okResponse = z.object({ ok: z.literal(true) });

const refundResolutionResponse = z.object({
  ok: z.literal(true),
  decision: z.enum(["approved", "rejected"]),
  refundedAmount: z.number(),
  commissionReversed: z.number(),
  proNetReversed: z.number(),
});

// KYVA SUPPORT — sponsorship tiers (monthly MXN). The benefits of each
// tier are brand presence only (sponsors wall, mentions, impact reports):
// sponsorship never buys search ranking, reviews or KYVA VERIFIED.
const SPONSOR_TIERS: Record<string, number> = {
  aliado: 1500,
  impulsor: 4000,
  principal: 9000,
};

const supportSubmitResponse = z.object({
  ok: z.literal(true),
  reference: z.string(),
  status: z.string(),
});

const contactSubmitResponse = z.object({
  ok: z.literal(true),
  delivered: z.boolean(),
});

// ---------- admin diagnostics expectations ----------
// What a healthy KYVA database must contain, stated independently of
// any migration record: the 12 catalog professionals the seed owns
// (the demo practice profile, the 8 starter professionals and the 3
// showcase profiles), every application table, and the columns later
// migrations added to the original tables — the exact objects whose
// silent absence emptied the marketplace on 2026-12-07 while every
// name-based check reported success. adminDiagnostics compares the
// LIVE database against this list; the Vercel runtime additionally
// repairs missing DDL at boot (repairSchemaDrift in
// api/_lib/runtime.ts).

const CATALOG_EXPECTED: Array<{ name: string; email: string }> = [
  { name: "Dilan Martínez (práctica demo)", email: "demo.pro@kyva.agency" },
  { name: "Mariana Robles", email: "mariana.robles@catalogo.kyva.agency" },
  { name: "Jorge Cárdenas", email: "jorge.cardenas@catalogo.kyva.agency" },
  { name: "Lucía Ferrer", email: "lucia.ferrer@catalogo.kyva.agency" },
  { name: "Andrés Molina", email: "andres.molina@catalogo.kyva.agency" },
  { name: "Valeria Sosa", email: "valeria.sosa@catalogo.kyva.agency" },
  { name: "Rodrigo Paz", email: "rodrigo.paz@catalogo.kyva.agency" },
  { name: "Camila Duarte", email: "camila.duarte@catalogo.kyva.agency" },
  { name: "Fernanda Ibarra", email: "fernanda.ibarra@catalogo.kyva.agency" },
  { name: "Denisse Figueroa Díaz", email: "denisse.figueroa@catalogo.kyva.agency" },
  { name: "Araceli Martínez", email: "araceli.martinez@catalogo.kyva.agency" },
  { name: "Néstor Dilan Durán Martínez", email: "nestor.duran@catalogo.kyva.agency" },
];

const SCHEMA_TABLES: string[] = [
  "users", "categories", "profiles", "services", "requests", "request_attachments", "proposals",
  "conversations", "messages", "favorites", "contracts", "payments",
  "payouts", "security_events", "subscriptions", "reviews",
  "notifications", "verifications", "wallet_deposits", "bookings",
  "profile_views", "project_tasks", "project_deliverables", "disputes",
  "reports", "support_entries", "abuse_events", "app_settings",
  "password_resets", "skill_tests", "referrals", "saved_searches",
  "recurring_plans", "contact_messages", "contact_challenges",
  "mp_payments", "fiscal_profiles", "invoices",
  "time_entries", "weekly_logs", "sessions",
  "form_submission_emails", "user_emails", "admin_audit_log",
  "suspension_appeals", "banned_identities",
];

const SCHEMA_COLUMNS: Array<[string, string]> = [
  ["users", "username"], ["users", "theme_pref"], ["users", "lang_pref"],
  ["users", "suspended_at"], ["users", "suspension_reason"], ["users", "appeal_deadline_at"],
  ["bookings", "cancel_fee_other_held"],
  ["users", "chat_public_key"], ["users", "chat_key_backup"],
  ["users", "tour_completed_at"], ["users", "avatar_blob_key"],
  ["users", "wallet_balance_mxn"], ["users", "referral_code"],
  ["users", "referred_by_id"], ["users", "must_change_password"],
  ["profiles", "availability_status"], ["profiles", "response_time"],
  ["profiles", "stripe_account_id"], ["profiles", "banner_blob_key"],
  ["profiles", "is_vip"], ["profiles", "is_pro"],
  ["services", "tiers"], ["services", "extras"], ["services", "billing_type"],
  ["contracts", "refund_from_status"], ["contracts", "payment_mode"],
  ["contracts", "escrow_status"], ["contracts", "delivered_at"],
  ["contracts", "include_nda"], ["contracts", "ip_transfer"],
  ["contracts", "recurring_plan_id"],
  ["contracts", "billing_type"], ["contracts", "hourly_rate_mxn"],
  ["payments", "commission_mxn"], ["payments", "pro_net_mxn"],
  ["payments", "referral_discount_mxn"],
  ["messages", "kind"], ["messages", "image_blob_key"],
  ["messages", "payload"], ["messages", "edited_at"],
  ["verifications", "cedula_blob_key"], ["verifications", "cedula_number"],
  ["verifications", "review_note"],
];

/** Raw read-only SQL for schema introspection (diagnostics only). */
async function rawAll(db: Db, text: string): Promise<Array<Record<string, unknown>>> {
  const runner = db as unknown as {
    all?: (q: unknown) => Promise<Array<Record<string, unknown>>>;
  };
  if (typeof runner.all !== "function") throw new Error("raw queries unavailable");
  const rows = await runner.all(sql.raw(text));
  return rows ?? [];
}

// ---------- Mercado Pago + CFDI (facturación) ----------
// Second payment rail, owner-chosen: Mercado Pago — card, MP account
// balance and cash at OXXO with a payment slip. Like KYVA PAY/Stripe,
// the rail runs in a clearly labeled TEST mode: charges are recorded
// with their real references and no real money moves until the owner
// pastes his Mercado Pago credentials in KYVA ADMIN and expressly
// activates live charging. CFDI invoicing follows the same rule: the
// full request → issue → cancel flow works in test mode with KYVA
// test folios, and real SAT-stamped CFDIs start only when the owner
// connects a PAC and each emisor loads their CSD certificates.

const MP_PROVIDER = {
  name: "Mercado Pago",
  mode: "test" as "test" | "live",
  liveCharges: false,
  oxxoExpiryHours: 72,
};

type MpRow = typeof schema.mpPayments.$inferSelect;

/** OXXO slip number: 14 numeric digits, grouped for display by the UI. */
function oxxoTicketNumber(): string {
  const bytes = new Uint8Array(14);
  try {
    crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => String(b % 10)).join("");
}

/** Marks every overdue pending OXXO slip as expired (lazy, on read). */
async function expireMpPayments(db: Db): Promise<void> {
  const now = new Date();
  const pending = await db
    .select()
    .from(schema.mpPayments)
    .where(and(eq(schema.mpPayments.status, "pending"), eq(schema.mpPayments.mpMethod, "oxxo")));
  for (const p of pending) {
    if (p.expiresAt && p.expiresAt.getTime() <= now.getTime()) {
      await db
        .update(schema.mpPayments)
        .set({ status: "expired", updatedAt: now })
        .where(eq(schema.mpPayments.id, p.id));
    }
  }
}

/** Membership activation shared by the Mercado Pago rail (mirrors `subscribe`). */
async function activateSubscriptionMp(db: Db, userId: number, plan: PlanKey, method: PayMethod, reference: string, ctx?: Ctx | null) {
  const price = priceForPlan(plan);
  await db.insert(schema.payments).values({
    userId,
    kind: "subscription",
    plan,
    amount: price,
    method,
    status: "confirmed_test",
    reference,
    commissionMxn: price,
    proNetMxn: 0,
  });
  const now = new Date();
  const end = new Date(now.getTime() + 30 * 864e5);
  const cancelled = await db
    .select()
    .from(schema.subscriptions)
    .where(and(eq(schema.subscriptions.userId, userId), eq(schema.subscriptions.plan, plan), eq(schema.subscriptions.status, "cancelled")))
    .limit(1);
  if (cancelled[0]) {
    await db
      .update(schema.subscriptions)
      .set({ status: "active", startedAt: now, currentPeriodEnd: end })
      .where(eq(schema.subscriptions.id, cancelled[0].id));
  } else {
    await db
      .insert(schema.subscriptions)
      .values({ userId, plan, status: "active", priceMxn: price, startedAt: now, currentPeriodEnd: end });
  }
  await notifyUser(ctx, db, userId, "subscription", `Tu membresía ${planDisplayName(plan)} pagada con Mercado Pago está activa hasta el ${end.toLocaleDateString("es-MX")}.`, "membership", { kind: "subscription", subject: "Tu membresía KYVA", bodyText: `Tu membresía ${planDisplayName(plan)} pagada con Mercado Pago está activa hasta el ${end.toLocaleDateString("es-MX")}.` });
}

/** Wallet deposit effect shared by the Mercado Pago rail (2% fee, mirrors `depositWallet`). */
async function applyWalletDepositMp(db: Db, userId: number, gross: number, method: PayMethod, reference: string, ctx?: Ctx | null): Promise<void> {
  const feeMxn = Math.round(gross * WALLET_DEPOSIT_FEE_RATE);
  const netMxn = gross - feeMxn;
  await db.insert(schema.walletDeposits).values({ userId, grossMxn: gross, feeMxn, netMxn, method, reference });
  await creditWallet(db, userId, netMxn);
  await notifyUser(ctx, db, userId, "payment", `Depósito a tu KYVA WALLET vía Mercado Pago (entorno de pruebas): ${moneyFmt(gross)}, cargo por depósito 2%: ${moneyFmt(feeMxn)}, acreditado: ${moneyFmt(netMxn)}. Comprobante ${reference}.`, "wallet", { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Depósito a tu KYVA WALLET vía Mercado Pago (entorno de pruebas): ${moneyFmt(gross)}, cargo por depósito 2%: ${moneyFmt(feeMxn)}, acreditado: ${moneyFmt(netMxn)}. Comprobante ${reference}.` });
}

/**
 * Applies a confirmed Mercado Pago payment's real effects, exactly
 * once: contract → the shared KYVA PAY settlement (95/5 split, escrow
 * double track); subscription → membership activation; wallet deposit
 * → 2% fee + balance credit. Throws when the underlying operation is
 * no longer applicable (e.g. the contract was already paid another
 * way), so a late OXXO confirmation can never double-charge.
 */
async function applyMpEffects(db: Db, mp: MpRow, ctx?: Ctx | null): Promise<void> {
  const ledgerMethod: PayMethod = mp.mpMethod === "oxxo" ? "oxxo" : "mercadopago";
  // A suspended payer or payee blocks the whole effect: the MP row
  // stays unconfirmed and the admin queue keeps it pending.
  if (await isSuspended(db, mp.userId)) throw new Error(SUSPENDED_MSG);
  if (mp.purpose === "contract") {
    if (!mp.contractId) throw new Error("Este pago no está ligado a una contratación.");
    const rows = await db.select().from(schema.contracts).where(eq(schema.contracts.id, mp.contractId)).limit(1);
    const c = rows[0];
    if (!c || c.clientId !== mp.userId) throw new Error("Contratación no encontrada para este pago.");
    if (await isSuspended(db, c.professionalId)) throw new Error(SUSPENDED_PEER_MSG);
    if (c.status !== "pending_payment") throw new Error("Esta contratación ya no está pendiente de pago: el pago de OXXO llegó después de otro pago o de una cancelación. KYVA ADMIN debe revisar la devolución.");
    const existing = await db
      .select()
      .from(schema.payments)
      .where(and(eq(schema.payments.contractId, c.id), eq(schema.payments.status, "confirmed_test")));
    if (existing.length > 0) throw new Error("Este pago ya fue registrado (protección contra pagos duplicados).");
    await settleContractPayment(db, c, mp.userId, ledgerMethod, ctx);
  } else if (mp.purpose === "subscription") {
    const plan: PlanKey = mp.plan === "professional" ? "professional" : mp.plan === "company" ? "company" : "client";
    const current = await activeSub(db, mp.userId, plan);
    if (current) throw new Error("Ya tienes esta membresía activa: el pago llegó después de otra activación. KYVA ADMIN debe revisar la devolución.");
    await activateSubscriptionMp(db, mp.userId, plan, ledgerMethod, mp.reference, ctx);
  } else {
    await applyWalletDepositMp(db, mp.userId, mp.amountMxn, ledgerMethod, mp.reference, ctx);
  }
}

/** Confirms a Mercado Pago payment (test-mode stand-in for the webhook) and applies its effects. */
async function confirmMpPaymentRow(db: Db, mp: MpRow, ctx?: Ctx | null): Promise<void> {
  await applyMpEffects(db, mp, ctx);
  await db
    .update(schema.mpPayments)
    .set({ status: "confirmed_test", confirmedAt: new Date(), updatedAt: new Date() })
    .where(eq(schema.mpPayments.id, mp.id));
}

// ---------- Antifraud: legal identity (KYC) + payment verification ----------
// The owner's rule: money that KYVA cannot watch arrive by itself — a
// SPEI transfer from the client's own bank, cash paid at an OXXO
// counter, anything on the Mercado Pago rail — only moves when the
// payer is a verified, identified person AND, for SPEI/OXXO, when KYVA
// ADMIN has matched the uploaded receipt against the operation. This
// is the platform's anti-fraud and anti-money-laundering backbone:
// every peso on those channels is tied to an official document, a
// legal name and an auditable review, which is exactly the evidence a
// legal claim needs if someone tries to defraud the platform.

type IdentityRow = typeof schema.identityVerifications.$inferSelect;
type PaymentVerificationRow = typeof schema.paymentVerifications.$inferSelect;

async function getIdentity(db: Db, userId: number): Promise<IdentityRow | undefined> {
  const rows = await db
    .select()
    .from(schema.identityVerifications)
    .where(eq(schema.identityVerifications.userId, userId))
    .limit(1);
  return rows[0];
}

/** Throws a precise, actionable error unless the user's legal identity is verified. */
async function requireVerifiedIdentity(db: Db, userId: number): Promise<IdentityRow> {
  const idv = await getIdentity(db, userId);
  if (!idv) {
    throw new Error("Antes de pagar por SPEI, OXXO o Mercado Pago necesitas verificar tu identidad: sube tu credencial de elector (INE) u otro documento oficial en Mi cuenta → Verificación de identidad. Es la regla antifraude de KYVA: por esos canales no se mueve dinero sin una persona real identificada detrás.");
  }
  if (idv.status === "pendiente") {
    throw new Error("Tu identidad está en revisión: en cuanto KYVA la apruebe podrás pagar por SPEI, OXXO o Mercado Pago. La revisión es manual para que ningún pago quede sin una persona real identificada detrás.");
  }
  if (idv.status === "rechazada") {
    throw new Error(`Tu verificación de identidad fue rechazada${idv.reviewNote ? `: ${idv.reviewNote}` : ""}. Vuelve a subir tu documento en Mi cuenta → Verificación de identidad para poder pagar por SPEI, OXXO o Mercado Pago.`);
  }
  return idv;
}

/** True when the user already has a payment verification awaiting review for the same operation. */
async function hasPendingVerification(db: Db, userId: number, kind: PaymentVerificationRow["kind"], contractId: number | null, mpPaymentId: number | null, weeklyLogId: number | null = null): Promise<boolean> {
  const rows = await db
    .select()
    .from(schema.paymentVerifications)
    .where(and(eq(schema.paymentVerifications.userId, userId), eq(schema.paymentVerifications.status, "pendiente"), eq(schema.paymentVerifications.kind, kind)));
  return rows.some((r) => (weeklyLogId !== null && r.weeklyLogId === weeklyLogId) || (contractId !== null && r.contractId === contractId && r.weeklyLogId === null) || (mpPaymentId !== null && r.mpPaymentId === mpPaymentId));
}

/** Settles an APPROVED weekly log: payment row + guaranteed 95/5 settlement + log marked paid. Shared by the card path and the SPEI verification approval. */
async function settleWeeklyLogPayment(db: Db, log: WeeklyLogRow, payerId: number, method: PayMethod, ctx?: Ctx | null): Promise<{ paymentId: number; reference: string; commission: number; proNet: number; payoutReference: string }> {
  const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, log.contractId)).limit(1))[0];
  if (!c) throw new Error("Contratación no encontrada.");
  if (await isSuspended(db, c.professionalId)) {
    throw new Error("El profesional de esta contratación está suspendido: el registro semanal no se puede pagar mientras su cuenta siga suspendida.");
  }
  if (await isSuspended(db, payerId)) throw new Error(SUSPENDED_MSG);
  // SAME FUNNEL RULE AS CONTRACTS (audit 2026-12-08): the callers
  // checked `approved` on their own copy of the log, so two concurrent
  // payments of the same week could both settle — the week paid twice,
  // 95% twice. The settlement re-reads the log and refuses anything
  // that is not still approved and unpaid, and the paid-mark below is
  // conditional on the log still being approved.
  const freshLog = (await db.select().from(schema.weeklyLogs).where(eq(schema.weeklyLogs.id, log.id)).limit(1))[0];
  if (!freshLog || freshLog.status !== "approved" || freshLog.paymentId) {
    throw new Error("Este registro semanal ya no está aprobado y listo para pagar: pudo pagarse por otro canal o devolverse al profesional.");
  }
  const { commission, proNet } = splitServicePayment(log.totalAmountMxn);
  const reference = ref("KYVA-PAY");
  const [pay] = await db
    .insert(schema.payments)
    .values({
      userId: payerId,
      counterpartyId: c.professionalId,
      kind: "service",
      contractId: c.id,
      amount: log.totalAmountMxn,
      method,
      status: "confirmed_test",
      reference,
      commissionMxn: commission,
      proNetMxn: proNet,
    })
    .returning({ id: schema.payments.id });
  const payoutReference = ref("KYVA-LIQ");
  await db.insert(schema.payouts).values({
    paymentId: pay!.id,
    professionalId: c.professionalId,
    contractId: c.id,
    grossMxn: log.totalAmountMxn,
    commissionMxn: commission,
    netMxn: proNet,
    status: "guaranteed",
    reference: payoutReference,
  });
  const now = new Date();
  // Conditional mark: only flips approved → paid. A concurrent second
  // payment finds the log already paid and is refused by the guard
  // above; the payment row it would have created never exists.
  await db.update(schema.weeklyLogs).set({ status: "paid", paymentId: pay!.id, paidAt: now, updatedAt: now }).where(and(eq(schema.weeklyLogs.id, log.id), eq(schema.weeklyLogs.status, "approved")));
  const paidLogs = await db.select().from(schema.weeklyLogs).where(eq(schema.weeklyLogs.contractId, c.id));
  const paidTotal = paidLogs.filter((l) => l.status === "paid").reduce((a, l) => a + l.totalAmountMxn, 0);
  await db.update(schema.contracts).set({ amount: paidTotal, updatedAt: now }).where(eq(schema.contracts.id, c.id));
  await notifyUser(ctx, db, c.professionalId, "payment", `Semana pagada (entorno de pruebas): ${moneyFmt(log.totalAmountMxn)} por el registro semanal de “${c.title}” (semana del ${log.weekStart}). Tu liquidación neta de ${moneyFmt(proNet)} (95%) quedó GARANTIZADA con el folio ${payoutReference}; la comisión KYVA del 5% es ${moneyFmt(commission)}.`, `contract:${c.id}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Semana pagada (entorno de pruebas): ${moneyFmt(log.totalAmountMxn)} por el registro semanal de “${c.title}” (semana del ${log.weekStart}). Tu liquidación neta de ${moneyFmt(proNet)} (95%) quedó GARANTIZADA con el folio ${payoutReference}; la comisión KYVA del 5% es ${moneyFmt(commission)}.` });
  await notifyUser(ctx, db, payerId, "payment", `Pago registrado (entorno de pruebas): ${moneyFmt(log.totalAmountMxn)} por la semana del ${log.weekStart} de “${c.title}”. Comprobante ${reference}. El profesional recibe el 95% (${moneyFmt(proNet)}), garantizado con el folio ${payoutReference}; KYVA retiene su 5% (${moneyFmt(commission)}).`, `contract:${c.id}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Pago registrado (entorno de pruebas): ${moneyFmt(log.totalAmountMxn)} por la semana del ${log.weekStart} de “${c.title}”. Comprobante ${reference}. El profesional recibe el 95% (${moneyFmt(proNet)}), garantizado con el folio ${payoutReference}; KYVA retiene su 5% (${moneyFmt(commission)}).` });
  return { paymentId: pay!.id, reference, commission, proNet, payoutReference };
}

/**
 * Applies the real effects of an APPROVED manual payment verification,
 * exactly once. Every branch re-validates that the underlying operation
 * is still applicable, so a late approval can never double-settle.
 */
async function applyPaymentVerification(db: Db, v: PaymentVerificationRow, ctx?: Ctx | null): Promise<void> {
  // Throws BEFORE any write, so the verification row stays pendiente
  // in the admin queue instead of settling money to/from a suspended
  // account. Admin sees the exact conflict and can retry after
  // reactivation (or refund manually).
  if (await isSuspended(db, v.userId)) throw new Error(SUSPENDED_MSG);
  if (v.contractId) {
    const cc = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, v.contractId)).limit(1))[0];
    if (cc && (await isSuspended(db, cc.professionalId))) throw new Error(SUSPENDED_PEER_MSG);
  }
  if (v.channel === "oxxo" && v.mpPaymentId) {
    const mp = (await db.select().from(schema.mpPayments).where(eq(schema.mpPayments.id, v.mpPaymentId)).limit(1))[0];
    if (!mp) throw new Error("La ficha de Mercado Pago ligada a esta verificación ya no existe.");
    if (mp.status !== "confirmed_test") await confirmMpPaymentRow(db, mp, ctx);
    return;
  }
  if (v.kind === "contract") {
    if (v.weeklyLogId) {
      const log = (await db.select().from(schema.weeklyLogs).where(eq(schema.weeklyLogs.id, v.weeklyLogId)).limit(1))[0];
      if (!log || log.clientId !== v.userId) throw new Error("Registro semanal no encontrado para esta verificación.");
      if (log.status !== "approved") throw new Error("Este registro semanal ya no está aprobado y listo para pagar: pudo pagarse por otro canal o devolverse al profesional. Revisa la devolución manualmente.");
      await settleWeeklyLogPayment(db, log, v.userId, "spei", ctx);
      return;
    }
    if (!v.contractId) throw new Error("La verificación no está ligada a una contratación.");
    const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, v.contractId)).limit(1))[0];
    if (!c || c.clientId !== v.userId) throw new Error("Contratación no encontrada para esta verificación.");
    if (c.status !== "pending_payment") throw new Error("Esta contratación ya no está pendiente de pago: el dinero llegó después de otro pago o de una cancelación. Revisa la devolución manualmente.");
    await settleContractPayment(db, c, v.userId, "spei", ctx);
    return;
  }
  if (v.kind === "wallet_deposit") {
    const feeMxn = Math.round(v.amountMxn * WALLET_DEPOSIT_FEE_RATE);
    const netMxn = v.amountMxn - feeMxn;
    await db.insert(schema.walletDeposits).values({ userId: v.userId, grossMxn: v.amountMxn, feeMxn, netMxn, method: "spei", reference: v.reference });
    await creditWallet(db, v.userId, netMxn);
    await notifyUser(ctx, db, v.userId, "payment", `Depósito SPEI verificado y acreditado a tu KYVA WALLET: ${moneyFmt(v.amountMxn)}, cargo por depósito 2%: ${moneyFmt(feeMxn)}, acreditado: ${moneyFmt(netMxn)}. Comprobante ${v.reference}.`, "wallet", { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Depósito SPEI verificado y acreditado a tu KYVA WALLET: ${moneyFmt(v.amountMxn)}, cargo por depósito 2%: ${moneyFmt(feeMxn)}, acreditado: ${moneyFmt(netMxn)}. Comprobante ${v.reference}.` });
    return;
  }
  // Subscription paid by SPEI through KYVA PAY.
  const plan: PlanKey = v.plan === "professional" ? "professional" : v.plan === "company" ? "company" : "client";
  const price = priceForPlan(plan);
  const current = await activeSub(db, v.userId, plan);
  if (current) throw new Error("El usuario ya tiene esta membresía activa: el pago llegó después de otra activación. Revisa la devolución manualmente.");
  await db.insert(schema.payments).values({ userId: v.userId, kind: "subscription", plan, amount: price, method: "spei", status: "confirmed_test", reference: v.reference, commissionMxn: price, proNetMxn: 0 });
  const now = new Date();
  const end = new Date(now.getTime() + 30 * 864e5);
  const cancelled = await db
    .select()
    .from(schema.subscriptions)
    .where(and(eq(schema.subscriptions.userId, v.userId), eq(schema.subscriptions.plan, plan), eq(schema.subscriptions.status, "cancelled")))
    .limit(1);
  if (cancelled[0]) {
    await db.update(schema.subscriptions).set({ status: "active", startedAt: now, currentPeriodEnd: end }).where(eq(schema.subscriptions.id, cancelled[0].id));
  } else {
    await db.insert(schema.subscriptions).values({ userId: v.userId, plan, status: "active", priceMxn: price, startedAt: now, currentPeriodEnd: end });
  }
  await notifyUser(ctx, db, v.userId, "subscription", `Tu membresía ${planDisplayName(plan)} pagada por SPEI quedó activa hasta el ${end.toLocaleDateString("es-MX")}.`, "membership", { kind: "subscription", subject: "Tu membresía KYVA", bodyText: `Tu membresía ${planDisplayName(plan)} pagada por SPEI quedó activa hasta el ${end.toLocaleDateString("es-MX")}.` });
}

// ---------- Fiscal data (CFDI) ----------
// SAT catalogs used by the invoice forms. Codes are the official
// c_RegimenFiscal / c_UsoCFDI keys; the labels are their official
// names. Only the common regimes/usos are listed — the profile stores
// the code, so the full catalog can grow without a migration.

const REGIMENES_FISCALES: Array<{ code: string; label: string }> = [
  { code: "601", label: "General de Ley Personas Morales" },
  { code: "603", label: "Personas Morales con Fines no Lucrativos" },
  { code: "605", label: "Sueldos y Salarios e Ingresos Asimilados a Salarios" },
  { code: "606", label: "Arrendamiento" },
  { code: "607", label: "Régimen de Enajenación o Adquisición de Bienes" },
  { code: "608", label: "Demás ingresos" },
  { code: "610", label: "Residentes en el Extranjero sin Establecimiento Permanente en México" },
  { code: "611", label: "Ingresos por Dividendos (socios y accionistas)" },
  { code: "612", label: "Personas Físicas con Actividades Empresariales y Profesionales" },
  { code: "614", label: "Ingresos por intereses" },
  { code: "615", label: "Régimen de los ingresos por obtención de premios" },
  { code: "616", label: "Sin obligaciones fiscales" },
  { code: "620", label: "Sociedades Cooperativas de Producción que optan por diferir sus ingresos" },
  { code: "621", label: "Incorporación Fiscal" },
  { code: "622", label: "Actividades Agrícolas, Ganaderas, Silvícolas y Pesqueras" },
  { code: "623", label: "Opcional para Grupos de Sociedades" },
  { code: "624", label: "Coordinados" },
  { code: "625", label: "Régimen de las Actividades Empresariales con ingresos a través de Plataformas Tecnológicas" },
  { code: "626", label: "Régimen Simplificado de Confianza" },
];

const USOS_CFDI: Array<{ code: string; label: string }> = [
  { code: "G01", label: "Adquisición de mercancías" },
  { code: "G03", label: "Gastos en general" },
  { code: "I01", label: "Construcciones" },
  { code: "I08", label: "Otra maquinaria y equipo" },
  { code: "D01", label: "Honorarios médicos, dentales y gastos hospitalarios" },
  { code: "D10", label: "Pagos por servicios educativos (colegiaturas)" },
  { code: "CP01", label: "Pagos" },
  { code: "S01", label: "Sin efectos fiscales" },
];

const RFC_RE = /^([A-ZÑ&]{4}\d{6}[A-Z0-9]{3}|[A-ZÑ&]{3}\d{6}[A-Z0-9]{3})$/;

function normalizeRfc(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s-]/g, "");
}

type FiscalRow = typeof schema.fiscalProfiles.$inferSelect;

function fiscalComplete(f: FiscalRow | undefined): boolean {
  return !!f && f.rfc !== "" && f.razonSocial !== "" && f.regimenFiscal !== "" && f.codigoPostal !== "";
}

function fiscalShape(f: FiscalRow) {
  return {
    rfc: f.rfc,
    razonSocial: f.razonSocial,
    regimenFiscal: f.regimenFiscal,
    codigoPostal: f.codigoPostal,
    usoCfdiDefault: f.usoCfdiDefault,
    complete: fiscalComplete(f),
    csdCerName: f.csdCerName,
    csdKeyName: f.csdKeyName,
    csdPasswordSet: f.csdKeyPassword !== "",
    hasCsd: f.csdCerBlobKey !== "" && f.csdKeyBlobKey !== "",
  };
}

type InvoiceRow = typeof schema.invoices.$inferSelect;

async function invoiceShape(db: Db, inv: InvoiceRow) {
  const contract = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, inv.contractId)).limit(1))[0];
  const client = (await db.select().from(schema.users).where(eq(schema.users.id, inv.clientId)).limit(1))[0];
  const pro = (await db.select().from(schema.users).where(eq(schema.users.id, inv.professionalId)).limit(1))[0];
  return {
    id: inv.id,
    contractId: inv.contractId,
    contractTitle: contract?.title ?? "",
    clientName: client?.name ?? "",
    professionalName: pro?.name ?? "",
    status: inv.status,
    receptorRfc: inv.receptorRfc,
    receptorRazonSocial: inv.receptorRazonSocial,
    receptorRegimen: inv.receptorRegimen,
    receptorCp: inv.receptorCp,
    usoCfdi: inv.usoCfdi,
    emisorRfc: inv.emisorRfc,
    emisorRazonSocial: inv.emisorRazonSocial,
    emisorRegimen: inv.emisorRegimen,
    totalMxn: inv.totalMxn,
    commissionMxn: inv.commissionMxn,
    proNetMxn: inv.proNetMxn,
    folio: inv.folio,
    cancelReason: inv.cancelReason,
    requestedAt: inv.requestedAt.toISOString(),
    issuedAt: inv.issuedAt ? inv.issuedAt.toISOString() : "",
    cancelledAt: inv.cancelledAt ? inv.cancelledAt.toISOString() : "",
  };
}

// ---------- actions ----------

// ---------- NDA (acuerdo de confidencialidad, migración 0042) ----------
//
// Hasta la Wave 1 el NDA era solo una línea de texto opcional en el
// alcance (include_nda): nadie firmaba nada. Desde aquí TODO contrato
// nuevo nace con NDA obligatorio (contracts.nda_required = 1) y ambas
// partes lo firman desde el detalle del contrato. La versión del
// acuerdo que cada parte acepta queda registrada en su firma, así
// que si el texto cambia mañana, lo ya firmado sigue apuntando a la
// versión que se aceptó.
//
// El texto es deliberadamente un acuerdo estándar entre las partes:
// no cita leyes ni artículos, no promete inmunidad legal absoluta
// y dice expresamente que cada parte puede consultar a un abogado.
const NDA_VERSION = "2026-12-09-v1";
const NDA_AGREEMENT_ES: string[] = [
  "ACUERDO DE CONFIDENCIALIDAD (NDA)",
  "1. Qué es información confidencial. Toda información no pública que una parte comparta con la otra para realizar este proyecto: ideas, planes de negocio, estrategias, precios y presupuestos, datos de clientes o usuarios, código, diseños, documentos, contraseñas y accesos, grabaciones y cualquier material marcado como confidencial o que por su naturaleza deba tratarse como tal.",
  "2. Obligaciones de cada parte. Cada parte se obliga a: (a) no divulgar la información confidencial de la otra parte a ninguna persona ajena al proyecto; (b) no usarla para ningún fin distinto a realizar el proyecto contratado; (c) protegerla con al menos el mismo cuidado con el que protege su propia información confidencial; y (d) limitar el acceso a ella solo a las personas que realmente la necesiten para el proyecto y que estén sujetas a una obligación equivalente de confidencialidad.",
  "3. Exclusiones. No es información confidencial la que: (a) ya era pública sin culpa de la parte que la recibió; (b) la parte receptora ya conocía antes de recibirla, sin obligación de confidencialidad; (c) la parte receptora recibe lícitamente de un tercero sin obligación de confidencialidad; o (d) debe divulgarse por orden de una autoridad competente, en cuyo caso la parte avisará a la otra con la mayor antelación posible y solo divulgará lo estrictamente requerido.",
  "4. Duración. Este acuerdo aplica durante todo el proyecto y durante 2 años después de que el proyecto termine, por cualquier motivo. Terminar el proyecto no extingue la obligación de confidencialidad sobre lo ya compartido.",
  "5. Propiedad y devolución. La información confidencial sigue siendo propiedad de la parte que la compartió. Al terminar el proyecto, o cuando la otra parte lo pida, cada parte devolverá o eliminará la información confidencial recibida y sus copias, salvo lo que deba conservarse por obligación legal o como comprobante de la contratación en KYVA.",
  "6. Consecuencias del incumplimiento. Si una parte incumple este acuerdo, la parte afectada podrá reclamar los daños y perjuicios que correspondan conforme a la ley aplicable. Nada en este acuerdo impide a la parte afectada acudir a las vías legales que le correspondan. KYVA no es parte de este acuerdo entre cliente y profesional: KYVA solo registra las firmas y guarda el documento firmado.",
  "7. Nota importante. Este es un acuerdo estándar entre las partes del proyecto, no es asesoría legal y no garantiza inmunidad legal absoluta ni un resultado concreto ante un juez o autoridad. Si tu proyecto maneja información especialmente sensible, consulta a un abogado antes de compartirla.",
];
const NDA_AGREEMENT_EN: string[] = [
  "NON-DISCLOSURE AGREEMENT (NDA)",
  "1. What confidential information is. All non-public information that one party shares with the other to carry out this project: ideas, business plans, strategies, prices and budgets, client or user data, code, designs, documents, passwords and credentials, recordings, and any material marked as confidential or that by its nature should be treated as such.",
  "2. Obligations of each party. Each party agrees to: (a) not disclose the other party's confidential information to anyone outside the project; (b) not use it for any purpose other than carrying out the contracted project; (c) protect it with at least the same care it uses for its own confidential information; and (d) limit access to it to only those people who genuinely need it for the project and who are bound by an equivalent duty of confidentiality.",
  "3. Exclusions. Information is not confidential when it: (a) was already public through no fault of the receiving party; (b) was already known to the receiving party before receipt, without a duty of confidentiality; (c) is lawfully received by the receiving party from a third party without a duty of confidentiality; or (d) must be disclosed by order of a competent authority, in which case the party will notify the other as early as possible and disclose only what is strictly required.",
  "4. Duration. This agreement applies for the whole project and for 2 years after the project ends, for any reason. Ending the project does not extinguish the duty of confidentiality over what was already shared.",
  "5. Ownership and return. Confidential information remains the property of the party that shared it. When the project ends, or when the other party asks, each party will return or delete the confidential information received and its copies, except what must be kept because of a legal obligation or as proof of the engagement on KYVA.",
  "6. Consequences of breach. If a party breaches this agreement, the affected party may claim the damages that apply under applicable law. Nothing in this agreement prevents the affected party from using the legal remedies available to it. KYVA is not a party to this agreement between client and professional: KYVA only records the signatures and stores the signed document.",
  "7. Important note. This is a standard agreement between the parties to the project; it is not legal advice and does not guarantee absolute legal immunity or any specific outcome before a court or authority. If your project involves especially sensitive information, consult a lawyer before sharing it.",
];
type NdaStatus = "not_applicable" | "pending" | "partial" | "signed";
type NdaSignatureRow = typeof schema.ndaSignatures.$inferSelect;
function ndaStatusOf(ndaRequired: boolean, sigs: NdaSignatureRow[]): NdaStatus {
  if (!ndaRequired) return "not_applicable";
  if (sigs.length >= 2) return "signed";
  if (sigs.length === 1) return "partial";
  return "pending";
}
// Firmas de varios contratos en una sola consulta, para que
// listContracts no haga una consulta por contrato.
async function ndaSignaturesByContract(db: Db, contractIds: number[]): Promise<Map<number, NdaSignatureRow[]>> {
  const out = new Map<number, NdaSignatureRow[]>();
  if (contractIds.length === 0) return out;
  const rows = await db.select().from(schema.ndaSignatures).where(inArray(schema.ndaSignatures.contractId, contractIds)).orderBy(schema.ndaSignatures.signedAt);
  for (const r of rows) {
    const list = out.get(r.contractId) ?? [];
    list.push(r);
    out.set(r.contractId, list);
  }
  return out;
}
// Documento firmado, byte-consistente: el servidor genera el mismo
// HTML a partir de los datos guardados (acuerdo + firmas + fechas),
// y el cliente descarga exactamente esa cadena, sin reescribirla.
function buildNdaDocumentHtml(args: {
  contract: typeof schema.contracts.$inferSelect;
  clientName: string;
  professionalName: string;
  signatures: NdaSignatureRow[];
}): string {
  const { contract, clientName, professionalName, signatures } = args;
  const byRole = new Map(signatures.map((s) => [s.role, s]));
  const clientSig = byRole.get("client");
  const proSig = byRole.get("professional");
  const fmt = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : "");
  const sigBlock = (label: string, name: string, sig: NdaSignatureRow | undefined) =>
    sig
      ? `<p><strong>${label}:</strong> ${escapeHtmlText(sig.legalName)}<br/>Firmado el ${escapeHtmlText(fmt(sig.signedAt))} (UTC) · Versión del acuerdo: ${escapeHtmlText(sig.agreementVersion)}</p>`
      : `<p><strong>${label}:</strong> ${escapeHtmlText(name)}<br/>PENDIENTE DE FIRMA</p>`;
  const sections = (lines: string[]) =>
    lines.map((l, i) => (i === 0 ? `<h2>${escapeHtmlText(l)}</h2>` : `<p>${escapeHtmlText(l)}</p>`)).join("\n");
  return [
    "<!DOCTYPE html>",
    "<html lang=\"es\"><head><meta charset=\"utf-8\"/>",
    `<title>NDA — ${escapeHtmlText(contract.title)} — KYVA AGENCY</title>`,
    "<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:32px auto;padding:0 20px;color:#111;line-height:1.6}h1{font-size:22px}h2{font-size:17px;margin-top:28px}hr{margin:28px 0}</style>",
    "</head><body>",
    "<h1>Acuerdo de confidencialidad (NDA) — KYVA AGENCY</h1>",
    `<p><strong>Proyecto:</strong> ${escapeHtmlText(contract.title)}<br/>`,
    `<strong>Contrato KYVA n.º:</strong> ${contract.id}<br/>`,
    `<strong>Cliente:</strong> ${escapeHtmlText(clientName)}<br/>`,
    `<strong>Profesional:</strong> ${escapeHtmlText(professionalName)}<br/>`,
    `<strong>Importe:</strong> ${moneyFmt(contract.amount)} MXN · <strong>Versión del acuerdo:</strong> ${NDA_VERSION}</p>`,
    sections(NDA_AGREEMENT_ES),
    "<hr/>",
    "<h2>Firmas</h2>",
    sigBlock("Cliente", clientName, clientSig),
    sigBlock("Profesional", professionalName, proSig),
    "<hr/>",
    sections(NDA_AGREEMENT_EN),
    "<hr/>",
    "<h2>Signatures</h2>",
    sigBlock("Client", clientName, clientSig),
    sigBlock("Professional", professionalName, proSig),
    "<p>Documento generado por KYVA AGENCY a partir de las firmas registradas en el servidor.</p>",
    "</body></html>",
  ].join("\n");
}

export const Actions = {
  bootstrap: defineAction({
    description: "Loads KYVA's home data: categories with counts, featured professionals, latest open requests and popular services.",
    request: z.object({}),
    response: z.object({
      categories: z.array(categoryShape),
      featured: z.array(profileShape),
      latestRequests: z.array(requestShape),
      popularServices: z.array(
        serviceShape.extend({
          professionalName: z.string(),
          category: z.string(),
          location: z.string(),
        }),
      ),
      counts: z.object({
        professionals: z.number(),
        requests: z.number(),
        services: z.number(),
        categories: z.number(),
        verified: z.number(),
        completedContracts: z.number(),
        // Real hero stats (never aspirational): reviews only from
        // completed contracts, satisfaction only from those real
        // reviews (null while there are none — no percentage is ever
        // invented), companies from real active company accounts.
        reviews: z.number(),
        satisfactionPct: z.number().nullable(),
        companies: z.number(),
      }),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      // Lazy expiry: suspensions whose 30 days passed with NO appeal
      // filed are deleted + banned here (see processExpiredSuspensions).
      await processExpiredSuspensions(db, ctx);
      await ensureShowcaseProfiles(db);
      const cats = await db.select().from(schema.categories);
      const allProfiles = await db.select().from(schema.profiles);
      // A suspended account leaves the public marketplace ENTIRELY —
      // not just its profile detail: its profile, its services and
      // its open requests disappear from every public list on this
      // home payload (featured, popular services, latest requests)
      // and stop counting in every public total (per-category counts
      // and the headline counters). Filtering only the profile row
      // while leaving its services behind is exactly the leak this
      // guard exists to close: a deactivated showcase profile kept
      // showing through "Most requested services".
      const allUsers = await db.select().from(schema.users);
      const suspendedIds = new Set(allUsers.filter((u) => u.status === "suspended").map((u) => u.id));
      const publicProfiles = allProfiles.filter((p) => !suspendedIds.has(p.userId));
      const openReqs = (
        await db
          .select()
          .from(schema.requests)
          .where(eq(schema.requests.status, "open"))
          .orderBy(desc(schema.requests.id))
      ).filter((r) => !suspendedIds.has(r.clientId));
      const categories = await Promise.all(
        cats.map(async (c) => ({
          id: c.id,
          name: c.name,
          slug: c.slug,
          blurb: c.blurb,
          icon: c.icon,
          subcategories: parseSubcategories(c.subcategories),
          professionalCount: publicProfiles.filter((p) => p.category === c.name).length,
          requestCount: openReqs.filter((r) => r.category === c.name).length,
        })),
      );
      const featuredProfiles = [...publicProfiles]
        .sort((a, b) => Number(b.identityVerified) - Number(a.identityVerified))
        .slice(0, 6);
      const featured = await Promise.all(featuredProfiles.map((p) => toProfile(db, p, ctx)));
      const latestRequests = await Promise.all(openReqs.slice(0, 6).map((r) => toRequest(db, r)));
      const publicProfileIds = new Set(publicProfiles.map((p) => p.id));
      const publicServices = (
        await db
          .select()
          .from(schema.services)
          .where(eq(schema.services.active, true))
          .orderBy(desc(schema.services.id))
      ).filter((s) => publicProfileIds.has(s.profileId));
      const popularServices = await Promise.all(
        publicServices.slice(0, 6).map(async (s) => {
          const prof = publicProfiles.find((p) => p.id === s.profileId);
          return {
            ...toService(s),
            professionalName: prof?.businessName || prof?.headline || "",
            category: prof?.category ?? "",
            location: prof?.location ?? "",
          };
        }),
      );
      const completedRows = await db
        .select({ id: schema.contracts.id, clientId: schema.contracts.clientId, professionalId: schema.contracts.professionalId })
        .from(schema.contracts)
        .where(eq(schema.contracts.status, "completed"));
      const completed = completedRows.filter(
        (c) => !suspendedIds.has(c.clientId) && !suspendedIds.has(c.professionalId),
      );
      // Real hero stats: reviews count only reviews tied to a
      // completed contract (reviews can only be left after a
      // completed, paid contract — the join makes that a guarantee,
      // not a hope); satisfaction is the average of those real
      // reviews' four scores as a percentage, and null while there
      // are no reviews at all, so the client shows an honest empty
      // state instead of inventing a percentage. Companies are real
      // active company accounts; suspended accounts never count.
      const completedIds = new Set(completed.map((c) => c.id));
      const realReviews = (await db.select().from(schema.reviews)).filter(
        (r) =>
          completedIds.has(r.contractId) &&
          !suspendedIds.has(r.clientId) &&
          !suspendedIds.has(r.professionalId),
      );
      const satisfactionPct =
        realReviews.length === 0
          ? null
          : Math.round(
              (realReviews.reduce(
                (a, r) => a + (r.quality + r.communication + r.professionalism + r.punctuality) / 4,
                0,
              ) /
                realReviews.length /
                5) *
                100,
            );
      const companies = allUsers.filter((u) => u.accountType === "company" && u.status === "active").length;
      return {
        categories,
        featured,
        latestRequests,
        popularServices,
        counts: {
          professionals: publicProfiles.length,
          requests: openReqs.length,
          services: publicServices.length,
          categories: cats.length,
          verified: publicProfiles.filter((p) => p.identityVerified).length,
          completedContracts: completed.length,
          reviews: realReviews.length,
          satisfactionPct,
          companies,
        },
      };
    },
  }),

  register: defineAction({
    description: "Creates a KYVA account (client, professional or company) and returns the session user. Includes anti-bot honeypot and registration rate limiting.",
    request: z.object({
      name: z.string().trim().min(2).max(80),
      email: z.string().trim().email().max(120),
      password: z.string().min(8).max(72),
      accountType: z.enum(["client", "professional", "company"]),
      phone: z.string().trim().max(20).default(""),
      location: z.string().trim().max(120).default(""),
      // Honeypot: a field real users never see or fill. Bots that fill
      // every field in the form trip it and the registration is rejected.
      website: z.string().max(200).optional().default(""),
      // Anti-bot timing signal: milliseconds the form was on screen
      // before submitting. Humans take seconds; scripted form-fillers
      // submit in well under a second. 0 = not reported (allowed).
      formElapsedMs: z.number().int().min(0).max(3_600_000).optional().default(0),
      // Optional referral code of the user who invited this account.
      // An unknown code is ignored (never blocks registration); a valid
      // one opens the referral row that later pays both sides.
      referralCode: z.string().trim().max(24).optional().default(""),
    }),
    response: z.object({ user: userShape, sessionToken: z.string() }),
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      const email = args.email.toLowerCase();
      if (args.website && args.website.trim() !== "") {
        await logSecurityEvent(db, email, "honeypot");
        throw new Error("No se pudo crear la cuenta. Inténtalo de nuevo.");
      }
      // Timing trap: a reported fill time under 1.5 s is not humanly
      // possible for this form — treat it as an automated submission.
      if (args.formElapsedMs > 0 && args.formElapsedMs < 1500) {
        await logSecurityEvent(db, email, "honeypot");
        throw new Error("No se pudo crear la cuenta. Inténtalo de nuevo.");
      }
      const recentRegs = await recentSecurityEvents(db, email, "register", 60);
      if (recentRegs >= 3) {
        throw new Error("Demasiados registros desde este correo. Espera una hora e inténtalo de nuevo.");
      }
      await logSecurityEvent(db, email, "register");
      const dup = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
      if (dup.length > 0) throw new Error("Ya existe una cuenta con este correo. Inicia sesión.");
      // Lifetime ban: a vetado de por vida cannot register again with
      // the same email or phone. The message is deliberately generic —
      // it never reveals the ban list or which identifier matched.
      if (await isBannedIdentity(db, { email, phone: args.phone })) {
        await logSecurityEvent(db, email, "banned_register");
        throw new Error("No se pudo crear la cuenta. Inténtalo de nuevo.");
      }
      assertPasswordStrength(args.password, email);
      // Resolve the inviter (if any) BEFORE inserting, so a self-code
      // or an unknown code simply means "no referral".
      let referrerId: number | null = null;
      if (args.referralCode.trim()) {
        const ref = await db
          .select()
          .from(schema.users)
          .where(eq(schema.users.referralCode, args.referralCode.trim().toUpperCase()))
          .limit(1);
        if (ref[0]) referrerId = ref[0].id;
      }
      const [u] = await db
        .insert(schema.users)
        .values({
          name: args.name,
          email,
          passwordHash: await hashPassword(args.password),
          accountType: args.accountType,
          phone: args.phone,
          location: args.location,
          referredById: referrerId ?? undefined,
          // First-time default appearance: light mode. The user can
          // switch to dark or auto at any time; the choice then syncs.
          themePref: "light",
        })
        .returning();
      // Every account owns its shareable code from birth.
      await ensureReferralCode(db, u!.id);
      if (referrerId !== null && referrerId !== u!.id) {
        await db.insert(schema.referrals).values({ referrerId, referredId: u!.id, status: "invited" });
        await notifyUser(ctx, db, referrerId, "referral", `${args.name} se registró en KYVA con tu invitación. Cuando complete su primera contratación, ambos recibirán ${moneyFmt(REFERRAL_REWARD_MXN)} reales en su KYVA WALLET.`, "wallet", { kind: "referral", subject: "KYVA WALLET: tu recompensa de referido", bodyText: `${args.name} se registró en KYVA con tu invitación. Cuando complete su primera contratación, ambos recibirán ${moneyFmt(REFERRAL_REWARD_MXN)} reales en su KYVA WALLET.` });
      }
      await notifyKyvaForm(ctx, db, {
        form: "registration",
        sourceId: u!.id,
        subject: `[KYVA] Nueva cuenta: ${args.name} (${args.accountType})`,
        bodyText: [
          "Se creó una cuenta nueva en KYVA AGENCY.",
          "",
          `Nombre: ${args.name}`,
          `Correo: ${email}`,
          `Tipo de cuenta: ${args.accountType}`,
          `Teléfono: ${args.phone || "—"}`,
          `Ubicación: ${args.location || "—"}`,
          referrerId !== null ? "Se registró con un código de invitación." : "Se registró sin código de invitación.",
        ].join("\n"),
        replyTo: email,
      });
      ctx.invalidateQueries();
      return { user: toUser(u!), sessionToken: await issueSession(db, u!.id) };
    },
  }),

  login: defineAction({
    description: "Signs in with email or username and password and returns the session user. The identifier field accepts either the account's email or its username (admin accounts carry a username; everyone else signs in with their email).",
    request: z.object({
      // Email OR username: no .email() validation here — a username
      // has no "@" and the browser must not reject it either (the
      // form field is type="text" for the same reason).
      email: z.string().trim().min(1).max(120),
      password: z.string().min(1).max(72),
    }),
    response: z.object({
      user: userShape,
      sessionToken: z.string(),
      // True only for a suspended account: the token is RESTRICTED —
      // it opens only getSuspensionStatus / submitAppeal / getMyAppeal
      // (whitelist in api/_lib/runtime.ts), so the user can see their
      // 30-day deadline and file their one appeal while suspended.
      suspended: z.boolean().default(false),
      suspensionReason: z.string().default(""),
      appealDeadlineAt: z.string().default(""),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      const email = args.email.toLowerCase();
      // Brute-force lockout: 5 failed attempts in 15 minutes locks sign-in
      // for that email until the window passes.
      const fails = await recentSecurityEvents(db, email, "login_fail", 15);
      if (fails >= 5) {
        throw new Error("Demasiados intentos fallidos. Por seguridad, espera 15 minutos antes de intentarlo de nuevo.");
      }
      // Resolve the identifier: FIRST by email, THEN by username —
      // both lowercased, exactly as each lookup already did on its
      // own. A username never contains "@", so an email identifier
      // simply finds nothing on the second lookup.
      const rows = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, email))
        .limit(1);
      let u = rows[0];
      if (!u) {
        const byUsername = await db
          .select()
          .from(schema.users)
          .where(eq(schema.users.username, email))
          .limit(1);
        u = byUsername[0];
      }
      // The administrator NEVER enters through the public login: that
      // door is the /admin route with the owner's unique username.
      // Refuse uniformly (same PBKDF2 burn, same log) so this check
      // leaks nothing about the account.
      if (u && u.accountType === "admin") {
        await burnPasswordCycle(args.password);
        await logSecurityEvent(db, email, "login_fail");
        throw new Error("La cuenta de administrador solo entra desde la ruta de administración (/admin) con el usuario del propietario.");
      }
      // Locked accounts (seeded catalog/demo accounts, whose stored
      // hash is a sentinel that verifies nothing) cannot sign in with
      // ANY password: burn the same cycle as a real verification.
      if (u && u.mustChangePassword) {
        await burnPasswordCycle(args.password);
        await logSecurityEvent(db, email, "login_fail");
        throw new Error(ADMIN_SETUP_REQUIRED_MSG);
      }
      // Equal-work rule: an unknown email burns the same PBKDF2 cycle
      // as a real verification, so timing cannot enumerate accounts.
      if (!u) await burnPasswordCycle(args.password);
      const matched = u ? await verifyPassword(args.password, u.passwordHash) : null;
      if (!u || !matched) {
        await logSecurityEvent(db, email, "login_fail");
        throw new Error("Correo o contraseña incorrectos.");
      }
      // Defense in depth: the retired, publicly known admin password
      // must never grant access again — even on a database that somehow
      // still holds it. Lock the account on the spot and force setup.
      if (u.accountType === "admin" && args.password === "kyva1234") {
        await db
          .update(schema.users)
          .set({ passwordHash: LOCKED_PASSWORD_HASH, mustChangePassword: true })
          .where(eq(schema.users.id, u.id));
        await logSecurityEvent(db, email, "login_fail");
        throw new Error(ADMIN_SETUP_REQUIRED_MSG);
      }
      if (u.status === "suspended") {
        // Restricted session: the user can ONLY see their suspension
        // status and file their appeal (see the authorize whitelist).
        // Every other call still returns the suspended 401.
        await logSecurityEvent(db, email, "login_ok");
        // Presence: signing in counts as being seen, even on a
        // restricted session.
        await db.update(schema.users).set({ lastSeenAt: new Date() }).where(eq(schema.users.id, u.id));
        return {
          user: toUser(u),
          sessionToken: await issueSession(db, u.id),
          suspended: true,
          suspensionReason: u.suspensionReason,
          appealDeadlineAt: u.appealDeadlineAt ? u.appealDeadlineAt.toISOString() : "",
        };
      }
      await logSecurityEvent(db, email, "login_ok");
      // Presence: a successful sign-in stamps the last-seen time.
      await db.update(schema.users).set({ lastSeenAt: new Date() }).where(eq(schema.users.id, u.id));
      // Transparent upgrade: v2 and legacy hashes are re-stored as v3
      // (PBKDF2-HMAC-SHA-256) on the next successful sign-in.
      if (matched === "legacy" || matched === "v2") {
        await db.update(schema.users).set({ passwordHash: await hashPassword(args.password) }).where(eq(schema.users.id, u.id));
      }
      return { user: toUser(u), sessionToken: await issueSession(db, u.id), suspended: false, suspensionReason: "", appealDeadlineAt: "" };
    },
  }),

  adminAuthStatus: defineAction({
    description: "Reports the administrator door state for the /admin route: the owner's unique username and whether the account still awaits its one-time activation.",
    request: z.object({}),
    response: z.object({ username: z.string(), activationRequired: z.boolean() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      // Selected by the owner's username, never "the first admin":
      // the super admin (CEO) is also an admin account and has its
      // own separate door — it must never leak into this one.
      const rows = await db.select().from(schema.users).where(eq(schema.users.username, ADMIN_USERNAME)).limit(1);
      return { username: ADMIN_USERNAME, activationRequired: !!rows[0]?.mustChangePassword };
    },
  }),

  adminActivate: defineAction({
    description: "One-time activation of the KYVA ADMIN account from the /admin route: the owner presents his private activation code (only its SHA-256 hash is stored; the code is consumed on use) and sets his own strong password. Works only while the account has no password yet; afterwards it can never be used again.",
    request: z.object({
      code: z.string().trim().min(8).max(80),
      newPassword: z.string().min(12).max(72),
    }),
    response: z.object({ user: userShape, sessionToken: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      // Tight attempt budget, recorded in the anti-abuse feed: five
      // tries per hour across the whole platform, then it locks.
      await enforceRateLimit(db, "platform:admin_activation", "admin_activation", 5, 60);
      const rows = await db.select().from(schema.users).where(eq(schema.users.username, ADMIN_USERNAME)).limit(1);
      const u = rows[0];
      if (!u || !u.mustChangePassword) {
        throw new Error("La cuenta de administrador ya está activada. Entra con tu usuario y tu contraseña.");
      }
      const storedHash = await getSetting(db, "admin_activation_code_hash");
      if (!storedHash) {
        throw new Error("No hay un código de activación vigente para esta cuenta. Pide uno nuevo al equipo de KYVA.");
      }
      const presented = await sha256Hex(args.code.replace(/\s+/g, "").toUpperCase());
      if (presented !== storedHash) {
        await logSecurityEvent(db, u.email, "login_fail");
        throw new Error("Código de activación incorrecto. Revisa el código que se te entregó en privado.");
      }
      assertPasswordStrength(args.newPassword, u.email);
      const [updated] = await db
        .update(schema.users)
        .set({ passwordHash: await hashPassword(args.newPassword), mustChangePassword: false })
        .where(eq(schema.users.id, u.id))
        .returning();
      // One-time means one time: the code's hash is wiped on use, so
      // the code can never activate (or re-activate) anything again.
      await setSetting(db, "admin_activation_code_hash", "");
      await logSecurityEvent(db, u.email, "login_ok");
      ctx.invalidateQueries();
      return { user: toUser(updated!), sessionToken: await issueSession(db, updated!.id) };
    },
  }),

  adminLogin: defineAction({
    description: "Administrator sign-in for the /admin route: only the owner's account (username dilan.admin, or its email) with the same brute-force lockout as the public login. The public email login refuses admin accounts, so this is the only door.",
    request: z.object({
      username: z.string().trim().max(60),
      password: z.string().min(1).max(72),
    }),
    response: z.object({ user: userShape, sessionToken: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      const username = args.username.toLowerCase();
      // Resolve the identifier: FIRST by username, THEN by email —
      // both lowercased. The authorization check below uses the
      // RESOLVED account's username, never the raw input.
      const rows = await db.select().from(schema.users).where(eq(schema.users.username, username)).limit(1);
      let u = rows[0];
      if (!u) {
        const byEmail = await db.select().from(schema.users).where(eq(schema.users.email, username)).limit(1);
        u = byEmail[0];
      }
      // Uniform refusal for any other username (same PBKDF2 burn as a
      // real verification): nothing reveals whether it exists.
      if (!u || u.accountType !== "admin" || u.username !== ADMIN_USERNAME) {
        await burnPasswordCycle(args.password);
        throw new Error("Usuario o contraseña incorrectos.");
      }
      const fails = await recentSecurityEvents(db, u.email, "login_fail", 15);
      if (fails >= 5) {
        throw new Error("Demasiados intentos fallidos. Por seguridad, espera 15 minutos antes de intentarlo de nuevo.");
      }
      if (u.mustChangePassword) {
        await burnPasswordCycle(args.password);
        await logSecurityEvent(db, u.email, "login_fail");
        throw new Error(ADMIN_SETUP_REQUIRED_MSG);
      }
      const matched = await verifyPassword(args.password, u.passwordHash);
      if (!matched) {
        await logSecurityEvent(db, u.email, "login_fail");
        throw new Error("Usuario o contraseña incorrectos.");
      }
      await logSecurityEvent(db, u.email, "login_ok");
      if (matched === "legacy" || matched === "v2") {
        await db.update(schema.users).set({ passwordHash: await hashPassword(args.password) }).where(eq(schema.users.id, u.id));
      }
      return { user: toUser(u), sessionToken: await issueSession(db, u.id) };
    },
  }),

  logout: defineAction({
    description: "Signs out: revokes the presented session token so it can never be used again, on this device or any other that copied it. The client clears its stored session right after.",
    request: z.object({
      userId: z.number().int().positive(),
      sessionToken: z.string().trim().min(10).max(200),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      try {
        await db
          .update(schema.sessions)
          .set({ revoked: true })
          .where(and(eq(schema.sessions.userId, args.userId), eq(schema.sessions.tokenHash, await sha256Hex(args.sessionToken))));
      } catch {
        // Revocation is best effort; the client clears its copy either way.
      }
      return { ok: true as const };
    },
  }),

  getSession: defineAction({
    description: "Returns the signed-in user's account, professional profile, subscriptions and unread counters.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      user: userShape,
      profile: profileShape.nullable(),
      subscriptions: z.array(subscriptionShape),
      unreadNotifications: z.number(),
      unreadMessages: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1);
      const u = rows[0];
      if (!u) throw new Error("La sesión ya no es válida. Inicia sesión de nuevo.");
      // A suspended account loses access immediately, even with a stored
      // session: the client clears its session when this throws.
      if (u.status === "suspended") throw new Error("Esta cuenta está suspendida. Contacta a soporte KYVA.");
      // Same for a locked account: if the admin account was locked (or
      // migrated into forced-setup state) while a session id was stored,
      // that session dies here instead of keeping admin access alive.
      if (u.mustChangePassword) throw new Error(ADMIN_SETUP_REQUIRED_MSG);
      const profRows = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, u.id)).limit(1);
      const profile = profRows[0] ? await toProfile(db, profRows[0], ctx) : null;
      const subs = await db
        .select()
        .from(schema.subscriptions)
        .where(eq(schema.subscriptions.userId, u.id))
        .orderBy(desc(schema.subscriptions.id));
      const notifs = await db
        .select()
        .from(schema.notifications)
        .where(and(eq(schema.notifications.userId, u.id), eq(schema.notifications.read, false)));
      const convs = await db
        .select()
        .from(schema.conversations)
        .where(or(eq(schema.conversations.clientId, u.id), eq(schema.conversations.professionalId, u.id)));
      let unreadMessages = 0;
      if (convs.length > 0) {
        const msgs = await db
          .select()
          .from(schema.messages)
          .where(inArray(schema.messages.conversationId, convs.map((c) => c.id)));
        unreadMessages = msgs.filter((m) => m.senderId !== u.id && m.readAt === null).length;
      }
      return {
        user: toUser(u, await blobUrl(ctx, u.avatarBlobKey)),
        profile,
        subscriptions: subs.map(toSub),
        unreadNotifications: notifs.length,
        unreadMessages,
      };
    },
  }),

  updateAccount: defineAction({
    description: "Updates the account holder's name, phone and location.",
    request: z.object({
      userId: z.number().int().positive(),
      name: z.string().trim().min(2).max(80),
      phone: z.string().trim().max(20),
      location: z.string().trim().max(120),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await db
        .update(schema.users)
        .set({ name: args.name, phone: args.phone, location: args.location })
        .where(eq(schema.users.id, args.userId));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  savePreferences: defineAction({
    description: "Saves the user's appearance (auto/light/dark) and language (es/en) preferences so they sync across devices.",
    request: z.object({
      userId: z.number().int().positive(),
      themePref: z.enum(["auto", "light", "dark"]),
      langPref: z.enum(["es", "en"]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.users)
        .set({ themePref: args.themePref, langPref: args.langPref })
        .where(eq(schema.users.id, args.userId));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  changePassword: defineAction({
    description: "Changes the signed-in account's password: verifies the current password, enforces the full composition policy (lowercase, uppercase, number, symbol, minimum length and the breach blocklist) and stores a fresh v3 PBKDF2 hash.",
    request: z.object({
      userId: z.number().int().positive(),
      currentPassword: z.string().min(1).max(72),
      newPassword: z.string().min(8).max(72),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "change_password", 10, 60);
      const rows = await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1);
      const u = rows[0];
      if (!u) throw new Error("La cuenta ya no existe. Inicia sesión de nuevo.");
      if (u.mustChangePassword) throw new Error(ADMIN_SETUP_REQUIRED_MSG);
      const matched = await verifyPassword(args.currentPassword, u.passwordHash);
      if (!matched) {
        await logSecurityEvent(db, u.email, "login_fail");
        throw new Error("Tu contraseña actual no es correcta.");
      }
      if (args.newPassword === args.currentPassword) {
        throw new Error("La contraseña nueva debe ser distinta de la actual.");
      }
      assertPasswordStrength(args.newPassword, u.email);
      await db
        .update(schema.users)
        .set({ passwordHash: await hashPassword(args.newPassword) })
        .where(eq(schema.users.id, u.id));
      await revokeSessions(db, u.id);
      await notifyUser(ctx, db, u.id, "security", "La contraseña de tu cuenta KYVA se cambió correctamente.", "account", { kind: "security", subject: "Seguridad de tu cuenta KYVA", bodyText: "La contraseña de tu cuenta KYVA se cambió correctamente." });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  // ---------- Password recovery ("¿Se te olvidó la contraseña?") ----------
  // Email-first by design: the 6-digit code MUST arrive at the
  // account's registered email (Resend — see the transactional-email
  // helpers above), because possessing the code is what proves the
  // person controls the account's address and data. The flow is three
  // separate server steps: requestPasswordReset generates the code and
  // emails it; verifyResetCode checks it WITHOUT consuming it and only
  // a correct code unlocks the new-password form; resetPassword
  // re-checks the code, applies the full registration password policy
  // and only then consumes the code. Only the code's SHA-256 hash is
  // ever stored, it expires 30 minutes after issue, it is single-use,
  // and 5 failed attempts cancel it. When email is not configured (no
  // Resend key in the environment or in KYVA ADMIN) — or a send fails —
  // the request stays in the KYVA ADMIN queue as the manual backup
  // (adminIssueResetCode) and the recovery screen says so honestly.

  passwordRecoveryStatus: defineAction({
    description: "Reports whether automatic recovery-code email is configured (a Resend API key in the deployment environment or saved by the owner in KYVA ADMIN), so the recovery screen can promise an emailed code only when one will really be sent.",
    privileged: [HostContracts.readResendEnv],
    request: z.object({}),
    response: z.object({ emailConfigured: z.boolean() }),
    async handler(ctx): Promise<{ emailConfigured: boolean }> {
      const db = ctx.db<typeof schema>();
      const cfg = await resendConfig(ctx, db);
      return { emailConfigured: cfg.configured };
    },
  }),

  requestPasswordReset: defineAction({
    description: "Step 1 of password recovery: registers the request and, when the account exists, generates the 6-digit code (only its SHA-256 hash is stored, 30-minute expiry) and emails it to the account's registered address via Resend. Always answers ok (no account enumeration). If email is not configured or the send fails, the request stays pending in the KYVA ADMIN queue as the manual backup.",
    privileged: [HostContracts.readResendEnv],
    request: z.object({
      email: z.string().trim().email().max(120),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      const email = args.email.toLowerCase();
      await enforceRateLimit(db, `email:${email}`, "password_reset_request", 3, 60);
      await enforceRateLimit(db, "platform:password_reset", "password_reset_request", 60, 60);
      const rows = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
      const u = rows[0];
      // Administrator accounts recover ONLY through the /admin door, and
      // suspended accounts through support review — neither gets a row
      // here, but the answer stays identical either way.
      if (u && u.accountType !== "admin" && u.status === "active") {
        await db
          .update(schema.passwordResets)
          .set({ status: "cancelled", updatedAt: new Date() })
          .where(and(eq(schema.passwordResets.userId, u.id), inArray(schema.passwordResets.status, ["pending", "code_issued"])));
        const inserted = await db
          .insert(schema.passwordResets)
          .values({ userId: u.id })
          .returning({ id: schema.passwordResets.id });
        const resetId = inserted[0]?.id;
        // Automatic email path: generate the code now and send it to
        // the registered address. The code only becomes usable if the
        // email actually left; on any failure the row falls back to
        // `pending` so KYVA ADMIN can still issue a code by hand.
        let emailed = false;
        const cfg = await resendConfig(ctx, db);
        if (cfg.configured && resetId) {
          const code = randomSixDigitCode();
          const expiresAt = new Date(Date.now() + 30 * 60_000);
          await db
            .update(schema.passwordResets)
            .set({ codeHash: await sha256Hex(code), codeExpiresAt: expiresAt, attempts: 0, status: "code_issued", updatedAt: new Date() })
            .where(eq(schema.passwordResets.id, resetId));
          emailed = await sendRecoveryCodeEmail(ctx, db, u.email, u.name, code);
          if (!emailed) {
            await db
              .update(schema.passwordResets)
              .set({ codeHash: "", codeExpiresAt: null, attempts: 0, status: "pending", updatedAt: new Date() })
              .where(eq(schema.passwordResets.id, resetId));
          }
        }
        const admins = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin"));
        for (const a of admins) {
          await notify(db, a.id, "security", emailed
            ? `Recuperación de contraseña: ${u.name} (${u.email}) pidió restablecer su contraseña y su código de 6 dígitos ya se envió automáticamente a su correo. La solicitud queda en la cola de KYVA ADMIN como respaldo.`
            : `Solicitud de recuperación de contraseña: ${u.name} (${u.email}) pidió restablecer su contraseña. El envío automático por correo no está disponible, así que quedó en la cola de KYVA ADMIN: verifica su identidad antes de generar su código.`, "admin");
        }
      }
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  adminListPasswordResets: defineAction({
    description: "Admin lists the open password-recovery requests (pending and code-issued), newest first, with the account's name and email so identity can be verified through the account's contact channel before issuing a code.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({
      resets: z.array(z.object({
        id: z.number(),
        userId: z.number(),
        name: z.string(),
        email: z.string(),
        status: z.string(),
        createdAt: z.string(),
        codeExpiresAt: z.string(),
        attempts: z.number(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const rows = await db
        .select()
        .from(schema.passwordResets)
        .where(inArray(schema.passwordResets.status, ["pending", "code_issued"]))
        .orderBy(desc(schema.passwordResets.id))
        .limit(50);
      const resets = [];
      for (const r of rows) {
        const owners = await db.select().from(schema.users).where(eq(schema.users.id, r.userId)).limit(1);
        const owner = owners[0];
        if (!owner) continue;
        resets.push({
          id: r.id,
          userId: r.userId,
          name: owner.name,
          email: owner.email,
          status: r.status,
          createdAt: r.createdAt.toISOString(),
          codeExpiresAt: r.codeExpiresAt ? r.codeExpiresAt.toISOString() : "",
          attempts: r.attempts,
        });
      }
      return { resets };
    },
  }),

  adminIssueResetCode: defineAction({
    description: "Manual backup for password recovery: admin issues (or re-issues) the 6-digit code for an open reset request after verifying the person's identity — used when automatic email is not configured or a send failed. Only the code's SHA-256 hash is stored, it expires in 30 minutes, and the plaintext code is returned exactly once, in this response, for the admin to hand to the person.",
    request: z.object({
      adminId: z.number().int().positive(),
      resetId: z.number().int().positive(),
    }),
    response: z.object({ ok: z.literal(true), code: z.string(), expiresAt: z.string() }),
    async handler(ctx, args): Promise<{ ok: true; code: string; expiresAt: string }> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      await enforceRateLimit(db, `user:${args.adminId}`, "admin_issue_reset_code", 20, 60);
      const rows = await db.select().from(schema.passwordResets).where(eq(schema.passwordResets.id, args.resetId)).limit(1);
      const r = rows[0];
      if (!r || (r.status !== "pending" && r.status !== "code_issued")) {
        throw new Error("Esa solicitud ya no está abierta. Pide a la persona que registre una nueva desde «¿Se te olvidó la contraseña?».");
      }
      const code = randomSixDigitCode();
      const expiresAt = new Date(Date.now() + 30 * 60_000);
      await db
        .update(schema.passwordResets)
        .set({ codeHash: await sha256Hex(code), codeExpiresAt: expiresAt, attempts: 0, status: "code_issued", updatedAt: new Date() })
        .where(eq(schema.passwordResets.id, r.id));
      ctx.invalidateQueries();
      const resetOwner = (await db.select().from(schema.users).where(eq(schema.users.id, r.userId)).limit(1))[0];
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: "admin",
        action: "reset_code_issued",
        targetType: "password_reset",
        targetId: r.id,
        targetName: resetOwner?.name ?? `usuario #${r.userId}`,
        detail: "Código de recuperación de 6 dígitos emitido a mano (el código en sí no queda registrado).",
      });
      return { ok: true as const, code, expiresAt: expiresAt.toISOString() };
    },
  }),

  verifyResetCode: defineAction({
    description: "Step 2 of password recovery: verifies the emailed 6-digit code against the account's open reset request WITHOUT consuming it — a wrong code only counts toward the 5-attempt limit, the 30-minute expiry applies, and only a correct code unlocks the new-password form (step 3 re-checks and consumes it in resetPassword).",
    request: z.object({
      email: z.string().trim().email().max(120),
      code: z.string().trim().regex(/^\d{6}$/, "El código debe tener 6 dígitos."),
    }),
    response: z.object({ ok: z.literal(true), verified: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true; verified: true }> {
      const db = ctx.db<typeof schema>();
      const email = args.email.toLowerCase();
      await enforceRateLimit(db, `email:${email}`, "password_reset_verify", 10, 60);
      await checkResetCode(db, email, args.code);
      return { ok: true as const, verified: true as const };
    },
  }),

  resetPassword: defineAction({
    description: "Step 3 of password recovery: re-verifies the emailed code (30-minute expiry, single use, cancelled after 5 failed attempts), enforces the full registration password policy, requires a password different from the current one, stores a fresh v3 PBKDF2 hash, consumes the code and clears the password-wrapped chat key backup so the previous session's keys die and the next sign-in mints a fresh KYVA CONNECT key pair.",
    request: z.object({
      email: z.string().trim().email().max(120),
      code: z.string().trim().regex(/^\d{6}$/, "El código debe tener 6 dígitos."),
      newPassword: z.string().min(8).max(72),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const email = args.email.toLowerCase();
      await enforceRateLimit(db, `email:${email}`, "password_reset_redeem", 10, 60);
      const { u, r } = await checkResetCode(db, email, args.code);
      // Same policy as registration, plus the new password must differ
      // from the current one (checked against the stored hash). A weak
      // password is rejected WITHOUT consuming the verified code.
      assertPasswordStrength(args.newPassword, u.email);
      if (await verifyPassword(args.newPassword, u.passwordHash)) {
        throw new Error("La contraseña nueva debe ser distinta de la anterior.");
      }
      await db
        .update(schema.users)
        .set({ passwordHash: await hashPassword(args.newPassword), chatKeyBackup: "" })
        .where(eq(schema.users.id, u.id));
      await revokeSessions(db, u.id);
      await db.update(schema.passwordResets).set({ status: "completed", codeHash: "", updatedAt: new Date() }).where(eq(schema.passwordResets.id, r.id));
      await db
        .update(schema.passwordResets)
        .set({ status: "cancelled", updatedAt: new Date() })
        .where(and(eq(schema.passwordResets.userId, u.id), inArray(schema.passwordResets.status, ["pending", "code_issued"])));
      await notifyUser(ctx, db, u.id, "security", "La contraseña de tu cuenta KYVA se restableció correctamente. Si no fuiste tú, contacta a soporte KYVA de inmediato.", "account", { kind: "security", subject: "Seguridad de tu cuenta KYVA", bodyText: "La contraseña de tu cuenta KYVA se restableció correctamente. Si no fuiste tú, contacta a soporte KYVA de inmediato." });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  chatKeyStatus: defineAction({
    description: "Returns the account's published KYVA CONNECT end-to-end-encryption public key (empty until the user's device publishes one). Only the public key ever reaches the server.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({ publicKey: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1);
      return { publicKey: rows[0]?.chatPublicKey ?? "" };
    },
  }),

  publishChatKey: defineAction({
    description: "Publishes the account's KYVA CONNECT E2EE public key (ECDH P-256 JWK) so conversation partners can derive the shared encryption key on their own devices. The private key is generated and stored only in the user's browser and is never sent.",
    request: z.object({
      userId: z.number().int().positive(),
      publicKey: z.string().trim().min(10).max(4096),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      // Shape check only: a P-256 public JWK. The server cannot (and
      // must not) do anything with this beyond handing it to the two
      // conversation participants.
      let parsed: { kty?: string; crv?: string };
      try {
        parsed = JSON.parse(args.publicKey) as { kty?: string; crv?: string };
      } catch {
        throw new Error("Clave pública no válida.");
      }
      if (parsed.kty !== "EC" || parsed.crv !== "P-256") {
        throw new Error("Clave pública no válida.");
      }
      await db
        .update(schema.users)
        .set({ chatPublicKey: args.publicKey })
        .where(eq(schema.users.id, args.userId));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  verifyContact: defineAction({
    description: "Marks the account email or phone as verified (KYVA VERIFIED basic checks).",
    request: z.object({
      userId: z.number().int().positive(),
      kind: z.enum(["email", "phone"]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await db
        .update(schema.users)
        .set(args.kind === "email" ? { emailVerified: true } : { phoneVerified: true })
        .where(eq(schema.users.id, args.userId));
      await notifyUser(ctx, db, args.userId, "verification", args.kind === "email" ? "Tu correo quedó verificado." : "Tu teléfono quedó verificado.", "verification", { kind: "verification", subject: "Tu verificación en KYVA", bodyText: args.kind === "email" ? "Tu correo quedó verificado." : "Tu teléfono quedó verificado." });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  saveProfile: defineAction({
    description: "Creates or updates the signed-in user's professional profile (KYVA PROFESSIONAL).",
    request: z.object({
      userId: z.number().int().positive(),
      businessName: z.string().trim().max(100),
      headline: z.string().trim().min(5).max(140),
      category: z.string().trim().min(2).max(60),
      specialties: z.string().trim().max(300),
      bio: z.string().trim().max(1200),
      location: z.string().trim().max(120),
      country: z.string().trim().max(60).default("México"),
      // Sucursal / despacho / consultorio: street address plus its
      // Google Maps link, shareable from the profile and the chat.
      officeAddress: z.string().trim().max(200).default(""),
      mapsUrl: z.string().trim().max(500).default(""),
      modality: z.enum(["presencial", "remoto", "ambos"]),
      priceFrom: z.number().int().min(0).max(10000000),
      yearsExperience: z.number().int().min(0).max(70),
      availableToday: z.boolean(),
      availabilityStatus: z.enum(["disponible", "ocupado", "no_disponible", "pronto"]).default("disponible"),
      responseTime: z.string().trim().max(40).default(""),
      socialLinks: z.string().trim().max(300),
    }),
    response: z.object({ profileId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      // Company accounts publish under their business name: a company
      // profile without it would show in the marketplace as a person.
      const ownerRows = await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1);
      // A lifetime-banned identity cannot create another profile — even
      // under a different email — when the phone or identity document
      // matches the ban list. Generic message, as in register.
      if (ownerRows[0]) {
        const ownerIdv = await getIdentity(db, args.userId);
        if (await isBannedIdentity(db, {
          email: ownerRows[0].email,
          phone: ownerRows[0].phone,
          docNumber: ownerIdv?.docNumber || ownerIdv?.curp || "",
        })) {
          throw new Error("No se pudo guardar el perfil. Inténtalo de nuevo.");
        }
      }
      if (ownerRows[0]?.accountType === "company" && !args.businessName.trim()) {
        throw new Error("Las cuentas de empresa deben indicar el nombre de la empresa: es el nombre que verán los clientes en el marketplace.");
      }
      if (args.mapsUrl && !isGoogleMapsUrl(args.mapsUrl)) {
        throw new Error("El enlace de ubicación debe ser un enlace de Google Maps (google.com/maps, maps.app.goo.gl…).");
      }
      // Duplicate-profile guard (owner rule, server-side only): the
      // same provider cannot hold a second, exactly-equal profile —
      // same normalized owner/business name in the same category —
      // under another account. Your own existing profile is excluded,
      // so editing it always keeps working.
      const dupProfile = await findDuplicateProfile(db, {
        userId: args.userId,
        ownerName: ownerRows[0]?.name ?? "",
        businessName: args.businessName,
        category: args.category,
      });
      if (dupProfile) {
        await db.insert(schema.abuseEvents).values({ actorKey: `user:${args.userId}`, kind: "duplicate_profile_blocked", blocked: true });
        throw new Error(DUPLICATE_PROFILE_MSG);
      }
      const values = {
        businessName: args.businessName,
        headline: args.headline,
        category: args.category,
        specialties: args.specialties,
        bio: args.bio,
        location: args.location,
        country: args.country.trim() || "México",
        officeAddress: args.officeAddress,
        mapsUrl: args.mapsUrl,
        modality: args.modality,
        priceFrom: args.priceFrom,
        yearsExperience: args.yearsExperience,
        availableToday: args.availableToday,
        availabilityStatus: args.availabilityStatus,
        responseTime: args.responseTime,
        socialLinks: args.socialLinks,
      };
      const existing = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, args.userId)).limit(1);
      let id: number;
      if (existing[0]) {
        await db.update(schema.profiles).set(values).where(eq(schema.profiles.id, existing[0].id));
        id = existing[0].id;
      } else {
        const [p] = await db.insert(schema.profiles).values({ userId: args.userId, ...values }).returning({ id: schema.profiles.id });
        id = p!.id;
        // A NEW professional on the marketplace: clients who saved a
        // matching supply search get their "new professional" alert.
        const fresh = (await db.select().from(schema.profiles).where(eq(schema.profiles.id, id)).limit(1))[0];
        if (fresh) await notifySupplySearches(db, fresh, ctx);
      }
      ctx.invalidateQueries();
      return { profileId: id };
    },
  }),

  uploadAvatar: defineAction({
    description: "Uploads the user's profile photo (JPG/PNG/WebP, max ~4 MB) to owned storage and sets it as their avatar everywhere.",
    request: z.object({
      userId: z.number().int().positive(),
      dataBase64: z.string().min(100).max(6_000_000),
      mimeType: z.string().max(40),
    }),
    response: z.object({ avatarUrl: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      const bytes = decodeImageUpload(args.dataBase64, args.mimeType);
      const key = unguessableBlobKey("avatars", args.userId, "avatar");
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      await db.update(schema.users).set({ avatarBlobKey: key }).where(eq(schema.users.id, args.userId));
      ctx.invalidateQueries();
      return { avatarUrl: await blobUrl(ctx, key) };
    },
  }),

  uploadBanner: defineAction({
    description: "Uploads the professional profile banner (JPG/PNG/WebP, max ~6 MB) shown as the public profile cover.",
    request: z.object({
      userId: z.number().int().positive(),
      dataBase64: z.string().min(100).max(8_000_000),
      mimeType: z.string().max(40),
    }),
    response: z.object({ bannerUrl: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const profRows = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, args.userId)).limit(1);
      const prof = profRows[0];
      if (!prof) throw new Error("Primero crea tu perfil profesional.");
      await assertAccountActive(db, args.userId);
      const bytes = decodeImageUpload(args.dataBase64, args.mimeType);
      const key = unguessableBlobKey("banners", prof.userId, "banner");
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      await db.update(schema.profiles).set({ bannerBlobKey: key }).where(eq(schema.profiles.id, prof.id));
      ctx.invalidateQueries();
      return { bannerUrl: await blobUrl(ctx, key) };
    },
  }),

  seedShowcaseProfiles: defineAction({
    description: "Publishes the three owner-named showcase professionals (Denisse Figueroa Díaz — psicología, Araceli Martínez — abogada, Néstor Dilan Durán Martínez — diseño y desarrollo) into the persistent database if they are not there yet. Idempotent: it never duplicates or overwrites existing rows.",
    request: z.object({}),
    response: z.object({ ok: z.literal(true), created: z.number(), present: z.number() }),
    async handler(ctx): Promise<{ ok: true; created: number; present: number }> {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      const r = await ensureShowcaseProfiles(db);
      ctx.invalidateQueries();
      return { ok: true as const, created: r.created, present: r.present };
    },
  }),

  googleAuthStatus: defineAction({
    description: "Reports whether Google sign-in is configured. It turns on when the owner saves his Google Cloud OAuth client (id + secret) in KYVA ADMIN; KYVA never fabricates Google credentials.",
    request: z.object({}),
    response: z.object({ configured: z.boolean(), provider: z.string() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const g = await googleClient(db);
      return { configured: g.configured, provider: "Google" };
    },
  }),

  googleAuthStart: defineAction({
    description: "Starts Google sign-in: returns Google's OAuth consent URL with a one-time CSRF state, or configured=false until the owner saves his Google Cloud client in KYVA ADMIN.",
    request: z.object({
      redirectUri: z.string().trim().url().max(500),
    }),
    response: z.object({ configured: z.boolean(), url: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const g = await googleClient(db);
      if (!g.configured) return { configured: false, url: "" };
      // Platform-wide budget on consent-URL issuance (anti-abuse feed).
      await enforceRateLimit(db, "platform:google_auth_start", "google_auth_start", 120, 60);
      const state = randomToken(24);
      await setSetting(db, "google_oauth_state", state);
      await setSetting(db, "google_oauth_state_at", String(Date.now()));
      const params = new URLSearchParams({
        client_id: g.clientId,
        redirect_uri: args.redirectUri,
        response_type: "code",
        scope: "openid email profile",
        state,
        access_type: "online",
        prompt: "select_account",
      });
      return { configured: true, url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` };
    },
  }),

  googleAuthCallback: defineAction({
    description: "Completes Google sign-in: validates the one-time state, exchanges the authorization code with Google, reads the Google-verified identity and signs the person in, creating their KYVA account (client) on first use.",
    request: z.object({
      code: z.string().trim().min(10).max(2000),
      state: z.string().trim().min(10).max(200),
      redirectUri: z.string().trim().url().max(500),
    }),
    response: z.object({
      user: userShape,
      sessionToken: z.string(),
      suspended: z.boolean().default(false),
      suspensionReason: z.string().default(""),
      appealDeadlineAt: z.string().default(""),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      const g = await googleClient(db);
      if (!g.configured) throw new Error("El acceso con Google aún no está configurado por el propietario.");
      // One-time CSRF state, valid for 10 minutes, consumed on use.
      const expectedState = await getSetting(db, "google_oauth_state");
      const stateAt = Number(await getSetting(db, "google_oauth_state_at") || 0);
      await setSetting(db, "google_oauth_state", "");
      await setSetting(db, "google_oauth_state_at", "0");
      if (!expectedState || expectedState !== args.state || Date.now() - stateAt > 10 * 60_000) {
        throw new Error("La sesión de Google expiró o no es válida. Inténtalo de nuevo.");
      }
      await enforceRateLimit(db, "platform:google_auth_callback", "google_auth_callback", 120, 60);
      // Exchange the authorization code for tokens at Google.
      let tokenJson: { access_token?: string; error?: string };
      try {
        const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            code: args.code,
            client_id: g.clientId,
            client_secret: g.clientSecret,
            redirect_uri: args.redirectUri,
            grant_type: "authorization_code",
          }).toString(),
        });
        tokenJson = (await tokenRes.json()) as { access_token?: string; error?: string };
      } catch {
        throw new Error("No se pudo contactar a Google. Inténtalo de nuevo en un momento.");
      }
      if (!tokenJson.access_token) throw new Error("Google no autorizó el acceso. Inténtalo de nuevo.");
      // Read the identity from Google's own userinfo endpoint: the
      // email only counts when Google itself marks it verified.
      let info: { email?: string; email_verified?: boolean; name?: string };
      try {
        const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
          headers: { Authorization: `Bearer ${tokenJson.access_token}` },
        });
        info = (await infoRes.json()) as { email?: string; email_verified?: boolean; name?: string };
      } catch {
        throw new Error("No se pudo verificar tu identidad con Google. Inténtalo de nuevo.");
      }
      const email = (info.email ?? "").trim().toLowerCase();
      if (!email || info.email_verified !== true) {
        throw new Error("Tu cuenta de Google no tiene un correo verificado. Usa otro método de acceso.");
      }
      const rows = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
      let u = rows[0];
      if (u) {
        // Google sign-in never bypasses the admin forced-setup lock.
        // A suspended account gets the same RESTRICTED session as
        // password sign-in (appeal only) instead of a generic refusal.
        if (u.mustChangePassword) throw new Error(ADMIN_SETUP_REQUIRED_MSG);
        if (u.status === "suspended") {
          return {
            user: toUser(u),
            sessionToken: await issueSession(db, u.id),
            suspended: true,
            suspensionReason: u.suspensionReason,
            appealDeadlineAt: u.appealDeadlineAt ? u.appealDeadlineAt.toISOString() : "",
          };
        }
        if (!u.emailVerified) {
          await db.update(schema.users).set({ emailVerified: true }).where(eq(schema.users.id, u.id));
          u = { ...u, emailVerified: true };
        }
      } else {
        // First Google sign-in creates the account — unless the email
        // belongs to a lifetime ban (generic message, as in register).
        if (await isBannedIdentity(db, { email })) {
          await logSecurityEvent(db, email, "banned_register");
          throw new Error("No se pudo crear la cuenta. Inténtalo de nuevo.");
        }
        // Its password is a random secret nobody knows (hashed like
        // any other), so the account is reachable through Google or a
        // future password set by its owner — never through a guessable
        // default.
        const [created] = await db
          .insert(schema.users)
          .values({
            name: (info.name ?? "").trim().slice(0, 80) || email.split("@")[0]!,
            email,
            passwordHash: await hashPassword(randomToken(24)),
            accountType: "client",
            emailVerified: true,
            themePref: "light",
          })
          .returning();
        u = created!;
      }
      await logSecurityEvent(db, email, "login_ok");
      ctx.invalidateQueries();
      return { user: toUser(u), sessionToken: await issueSession(db, u.id), suspended: false, suspensionReason: "", appealDeadlineAt: "" };
    },
  }),

  adminGetGoogleAuth: defineAction({
    description: "Admin reads the Google sign-in configuration state: whether it is on and which client id is saved. The client secret is never returned.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({ configured: z.boolean(), clientId: z.string(), secretSet: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const g = await googleClient(db);
      return { configured: g.configured, clientId: g.clientId, secretSet: g.clientSecret !== "" };
    },
  }),

  adminSetGoogleAuth: defineAction({
    description: "Admin saves (or clears, with empty fields) the owner's Google Cloud OAuth client id + secret, turning Google sign-in on or off. The secret is stored write-only and never returned by any action.",
    request: z.object({
      adminId: z.number().int().positive(),
      clientId: z.string().trim().max(200),
      clientSecret: z.string().trim().max(200),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      await enforceRateLimit(db, `user:${args.adminId}`, "admin_google_auth", 10, 60);
      if (args.clientId === "" && args.clientSecret === "") {
        await setSetting(db, "google_client_id", "");
        await setSetting(db, "google_client_secret", "");
        ctx.invalidateQueries();
        return { ok: true as const };
      }
      if (!args.clientId.endsWith(".apps.googleusercontent.com")) {
        throw new Error("Ese Client ID no parece de Google Cloud: debe terminar en .apps.googleusercontent.com.");
      }
      if (args.clientSecret.length < 10) {
        throw new Error("El Client Secret parece incompleto. Copia el valor completo desde Google Cloud.");
      }
      await setSetting(db, "google_client_id", args.clientId);
      await setSetting(db, "google_client_secret", args.clientSecret);
      await notify(db, args.adminId, "security", "El inicio de sesión con Google quedó configurado y activo en KYVA.", "admin");
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: "admin",
        action: "settings_changed",
        targetType: "app_setting",
        targetId: 0,
        targetName: "adminSetGoogleAuth",
        detail: "Credenciales de Google OAuth actualizadas desde KYVA ADMIN (el secreto nunca queda registrado).",
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  adminGetEmailConfig: defineAction({
    description: "Admin reads the transactional-email (Resend) configuration state: whether recovery-code email is on, where the API key comes from (deployment environment variable or this panel) and which sender address is saved. The API key itself is never returned.",
    privileged: [HostContracts.readResendEnv],
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({
      configured: z.boolean(),
      source: z.string(),
      fromEmail: z.string(),
      keySet: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const cfg = await resendConfig(ctx, db);
      return { configured: cfg.configured, source: cfg.source, fromEmail: cfg.fromEmail, keySet: cfg.apiKey !== "" };
    },
  }),

  adminSetEmailConfig: defineAction({
    description: "Admin saves (or clears, with empty fields) the owner's Resend API key and optional sender address, turning automatic recovery-code email on or off. The key is stored write-only and never returned by any action; a RESEND_API_KEY environment variable, when set, takes precedence over the panel key.",
    request: z.object({
      adminId: z.number().int().positive(),
      apiKey: z.string().trim().max(200),
      fromEmail: z.string().trim().max(160),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      await enforceRateLimit(db, `user:${args.adminId}`, "admin_email_config", 10, 60);
      if (args.apiKey === "" && args.fromEmail === "") {
        await setSetting(db, "resend_api_key", "");
        await setSetting(db, "resend_from_email", "");
        ctx.invalidateQueries();
        return { ok: true as const };
      }
      if (!args.apiKey.startsWith("re_") || args.apiKey.length < 12) {
        throw new Error("Esa clave no parece de Resend: las claves API de Resend empiezan con «re_». Cópiala completa desde resend.com → API Keys.");
      }
      if (args.fromEmail !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(args.fromEmail)) {
        throw new Error("El correo remitente no es válido. Escribe la dirección completa, por ejemplo hola@tudominio.com.");
      }
      await setSetting(db, "resend_api_key", args.apiKey);
      await setSetting(db, "resend_from_email", args.fromEmail);
      await notify(db, args.adminId, "security", "El correo automático de KYVA (Resend) quedó configurado: los códigos de recuperación ya se envían solos al correo de cada cuenta.", "admin");
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: "admin",
        action: "settings_changed",
        targetType: "app_setting",
        targetId: 0,
        targetName: "adminSetEmailConfig",
        detail: "Clave de Resend / remitente actualizados desde KYVA ADMIN (la clave en sí nunca queda registrada).",
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  searchProfessionals: defineAction({
    description: "Searches the marketplace: filters professionals by text, category, location, modality, price and availability.",
    request: z.object({
      query: z.string().trim().max(120).default(""),
      category: z.string().trim().max(60).default(""),
      subcategory: z.string().trim().max(80).default(""),
      country: z.string().trim().max(60).default(""),
      location: z.string().trim().max(120).default(""),
      modality: z.enum(["", "presencial", "remoto", "ambos"]).default(""),
      maxPrice: z.number().int().min(0).max(10000000).default(0),
      availableOnly: z.boolean().default(false),
      verifiedOnly: z.boolean().default(false),
      sort: z.enum(["relevance", "price_asc", "price_desc", "rating", "experience"]).default("relevance"),
    }),
    response: z.object({
      professionals: z.array(profileShape),
      // Real related professionals shown ONLY as suggestions when the
      // filters return nothing (same category ignoring the other
      // filters, else the best-rated professionals). Labeled in the UI
      // as suggestions — never as results of the search.
      suggestions: z.array(profileShape),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      const rows = await db.select().from(schema.profiles);
      // The owner's name is part of the searchable text: people look
      // professionals up by name ("Araceli", "Néstor"), and a profile
      // whose business name differs from the person's name must still
      // be found.
      const userRows = await db.select().from(schema.users);
      const nameOfUser = new Map(userRows.map((u) => [u.id, u.name]));
      // A suspended account leaves the public marketplace at once:
      // its profile is never listed (suspension is the reversible
      // removal KYVA ADMIN applies; reactivating restores it).
      const suspendedIds = new Set(userRows.filter((u) => u.status === "suspended").map((u) => u.id));
      const q = args.query.trim();
      const loc = normalizeText(args.location);
      const ctry = normalizeText(args.country);
      const filtered = rows.filter((p) => {
        if (suspendedIds.has(p.userId)) return false;
        if (args.category && p.category !== args.category) return false;
        // País: KYVA es internacional — un profesional de cualquier
        // país se encuentra filtrando por el suyo; sin filtro, todos.
        if (ctry && normalizeText(p.country) !== ctry) return false;
        // Subcategoría: coincide contra las especialidades y el
        // titular del perfil (el vocabulario de la taxonomía).
        if (args.subcategory && !textMatches(`${p.specialties} ${p.headline} ${p.businessName}`, args.subcategory)) return false;
        if (args.modality && p.modality !== args.modality && p.modality !== "ambos") return false;
        if (args.maxPrice > 0 && p.priceFrom > args.maxPrice) return false;
        if (args.availableOnly && p.availabilityStatus !== "disponible") return false;
        if (args.verifiedOnly && !p.identityVerified) return false;
        if (loc && !normalizeText(p.location).includes(loc) && !normalizeText(p.country).includes(loc)) return false;
        if (q) {
          const hay = `${nameOfUser.get(p.userId) ?? ""} ${p.businessName} ${p.headline} ${p.category} ${p.specialties} ${p.location}`;
          if (!textMatches(hay, q)) return false;
        }
        return true;
      });
      const profiles = await Promise.all(filtered.map((p) => toProfile(db, p, ctx)));
      profiles.sort((a, b) => {
        switch (args.sort) {
          case "price_asc": return a.priceFrom - b.priceFrom;
          case "price_desc": return b.priceFrom - a.priceFrom;
          case "rating": return (b.rating ?? -1) - (a.rating ?? -1);
          case "experience": return b.yearsExperience - a.yearsExperience;
          default: return Number(b.identityVerified) - Number(a.identityVerified) || (b.rating ?? 0) - (a.rating ?? 0);
        }
      });
      // Suggestions only when the filters return nothing: real rows
      // from the same category (ignoring city, price, modality and
      // the rest), else the best-rated professionals on the platform.
      let suggestions: Array<z.infer<typeof profileShape>> = [];
      if (profiles.length === 0) {
        const pool = rows.filter((p) => !suspendedIds.has(p.userId));
        const sameCat = args.category ? pool.filter((p) => p.category === args.category) : [];
        const base = sameCat.length > 0 ? sameCat : pool;
        const ranked = await Promise.all(base.map((p) => toProfile(db, p, ctx)));
        ranked.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.completedContracts - a.completedContracts);
        suggestions = ranked.slice(0, 3);
      }
      return { professionals: profiles, suggestions };
    },
  }),

  getProfessional: defineAction({
    description: "Returns one professional's full public profile: services, reviews and verification badges. Also reports whether the viewer already has a paid contract with this professional — the purchase that unlocks direct messaging with them.",
    request: z.object({
      profileId: z.number().int().positive(),
      viewerId: z.number().int().min(0).default(0),
    }),
    response: z.object({
      profile: profileShape.nullable(),
      // What happened to this profile: "active" (normal), "suspended"
      // (under review — the account is suspended and may come back on
      // a successful appeal) or "deleted" (the profile/account is gone
      // for good). The client renders the matching state instead of a
      // generic "no disponible": suspended = "Este perfil se encuentra
      // en revisión", deleted = "Perfil eliminado".
      accountStatus: z.string(),
      services: z.array(serviceShape),
      // True when the viewer already paid this professional at least
      // once: their direct chat is unlocked. False (the default for
      // anonymous or new viewers) means the profile's message door
      // shows the buy-first panel instead of opening a chat.
      viewerHasPaidContract: z.boolean(),
      // The viewer's own PAID contracts with this professional
      // (newest first): KYVA AGENDA binds each appointment to one of
      // these, so the booking form offers exactly the asesorías the
      // client already paid for. Empty for anonymous viewers.
      viewerPaidContracts: z.array(z.object({ id: z.number(), title: z.string() })),
      reviews: z.array(
        z.object({
          id: z.number(),
          clientName: z.string(),
          quality: z.number(),
          communication: z.number(),
          professionalism: z.number(),
          punctuality: z.number(),
          comment: z.string(),
          response: z.string(),
          // Photos the client attached to this review (public URLs).
          imageUrls: z.array(z.string()),
          createdAt: z.string(),
        }),
      ),
      // Live per-service rating + review count (reviews whose
      // contract hired that exact service). Services with no linked
      // reviews simply have no entry here.
      serviceStats: z.array(
        z.object({
          serviceId: z.number(),
          rating: z.number(),
          reviewCount: z.number(),
        }),
      ),
      isFavorite: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.profiles).where(eq(schema.profiles.id, args.profileId)).limit(1);
      const p = rows[0];
      // A profile whose row is gone was deleted with its account
      // (suspension appeal rejected / 30 days without appeal / owner
      // deleted it): the detail page says "Perfil eliminado".
      if (!p) {
        return { profile: null, accountStatus: "deleted", services: [], reviews: [], serviceStats: [], isFavorite: false, viewerHasPaidContract: false, viewerPaidContracts: [] };
      }
      // A suspended account's profile stays in the database (an
      // approved appeal restores it exactly), but it is out of the
      // public marketplace: the detail page says "Este perfil se
      // encuentra en revisión" and shows no content.
      const ownerRows = await db.select().from(schema.users).where(eq(schema.users.id, p.userId)).limit(1);
      if (ownerRows[0]?.status === "suspended") {
        return { profile: null, accountStatus: "suspended", services: [], reviews: [], serviceStats: [], isFavorite: false, viewerHasPaidContract: false, viewerPaidContracts: [] };
      }
      // KYVA INSIGHTS: record a real profile view (never the owner's own).
      if (args.viewerId !== p.userId) {
        await db.insert(schema.profileViews).values({
          profileId: p.id,
          viewerId: args.viewerId > 0 ? args.viewerId : null,
        });
      }
      const profile = await toProfile(db, p, ctx);
      const svcs = await db
        .select()
        .from(schema.services)
        .where(and(eq(schema.services.profileId, p.id), eq(schema.services.active, true)))
        .orderBy(desc(schema.services.id));
      const revRowsAll = await db
        .select()
        .from(schema.reviews)
        .where(eq(schema.reviews.professionalId, p.userId))
        .orderBy(desc(schema.reviews.id));
      // Reviews by suspended clients are hidden, like their ratings.
      const revClients = revRowsAll.length > 0
        ? await db.select().from(schema.users).where(inArray(schema.users.id, revRowsAll.map((r) => r.clientId)))
        : [];
      const suspendedRevClients = new Set(revClients.filter((u) => u.status === "suspended").map((u) => u.id));
      const revRows = revRowsAll.filter((r) => !suspendedRevClients.has(r.clientId));
      const reviews = await Promise.all(
        revRows.map(async (r) => {
          const c = await db.select().from(schema.users).where(eq(schema.users.id, r.clientId)).limit(1);
          return {
            id: r.id,
            clientName: c[0]?.name ?? "",
            quality: r.quality,
            communication: r.communication,
            professionalism: r.professionalism,
            punctuality: r.punctuality,
            comment: r.comment,
            response: r.response,
            imageUrls: await reviewImageUrls(ctx, r.imageKeys),
            createdAt: r.createdAt.toISOString(),
          };
        }),
      );
      const serviceStats = await serviceReviewStats(db, p.userId);
      let isFavorite = false;
      if (args.viewerId > 0) {
        const fav = await db
          .select()
          .from(schema.favorites)
          .where(and(eq(schema.favorites.userId, args.viewerId), eq(schema.favorites.profileId, p.id)))
          .limit(1);
        isFavorite = fav.length > 0;
      }
      const viewerHasPaidContract =
        args.viewerId > 0 && args.viewerId !== p.userId
          ? await pairHasPaidContract(db, args.viewerId, p.userId)
          : false;
      const viewerPaidContracts =
        args.viewerId > 0 && args.viewerId !== p.userId
          ? (await paidContractsBetween(db, args.viewerId, p.userId)).map((c) => ({ id: c.id, title: c.title }))
          : [];
      return {
        profile,
        accountStatus: "active",
        services: svcs.map(toService),
        reviews,
        serviceStats,
        isFavorite,
        viewerHasPaidContract,
        viewerPaidContracts,
      };
    },
  }),

  toggleFavorite: defineAction({
    description: "Saves or removes a professional profile from the user's favorites.",
    request: z.object({
      userId: z.number().int().positive(),
      profileId: z.number().int().positive(),
    }),
    response: z.object({ isFavorite: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.favorites)
        .where(and(eq(schema.favorites.userId, args.userId), eq(schema.favorites.profileId, args.profileId)))
        .limit(1);
      if (existing[0]) {
        await db.delete(schema.favorites).where(eq(schema.favorites.id, existing[0].id));
        ctx.invalidateQueries();
        return { isFavorite: false };
      }
      const prof = (await db.select().from(schema.profiles).where(eq(schema.profiles.id, args.profileId)).limit(1))[0];
      if (!prof) throw new Error("Perfil no encontrado.");
      if (await isSuspended(db, prof.userId)) {
        throw new Error("Este profesional está suspendido: no se puede guardar en favoritos mientras su cuenta siga suspendida.");
      }
      await db.insert(schema.favorites).values({ userId: args.userId, profileId: args.profileId });
      ctx.invalidateQueries();
      return { isFavorite: true };
    },
  }),

  listFavorites: defineAction({
    description: "Lists the user's saved favorite professionals, plus the ones currently under review (suspended): those stay visible as 'Este perfil se encuentra en revisión' with their name, so the user knows what happened instead of the favorite silently vanishing.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      professionals: z.array(profileShape),
      hiddenCount: z.number(),
      underReview: z.array(z.object({ profileId: z.number(), name: z.string() })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const favs = await db.select().from(schema.favorites).where(eq(schema.favorites.userId, args.userId)).orderBy(desc(schema.favorites.id));
      const userRows = await db.select().from(schema.users);
      const suspendedIds = new Set(userRows.filter((u) => u.status === "suspended").map((u) => u.id));
      const out = [];
      let hiddenCount = 0;
      const underReview: Array<{ profileId: number; name: string }> = [];
      for (const f of favs) {
        const rows = await db.select().from(schema.profiles).where(eq(schema.profiles.id, f.profileId)).limit(1);
        // A suspended professional's profile is unavailable everywhere,
        // favorites included — it comes back if the account is reactivated.
        if (!rows[0]) continue;
        if (suspendedIds.has(rows[0].userId)) {
          // Not hidden: the user sees the name with the review state.
          underReview.push({ profileId: rows[0].id, name: rows[0].businessName || userRows.find((u) => u.id === rows[0]!.userId)?.name || "" });
          hiddenCount++;
          continue;
        }
        out.push(await toProfile(db, rows[0], ctx));
      }
      return { professionals: out, hiddenCount, underReview };
    },
  }),

  createService: defineAction({
    description: "Publishes a new service on the professional's profile, optionally with tiered packages (up to 3 levels) and paid extras (up to 6). Billing can be fixed price or hourly (price is then the hourly rate, worked with timer + weekly log). Clients whose saved supply searches match the professional are alerted.",
    request: z.object({
      userId: z.number().int().positive(),
      title: z.string().trim().min(5).max(140),
      description: z.string().trim().max(800),
      price: z.number().int().min(0).max(10000000),
      billingType: z.enum(["fixed", "hourly"]).default("fixed"),
      deliveryTime: z.string().trim().max(80),
      tiers: z.array(tierShape).max(3).default([]),
      extras: z.array(extraShape).max(6).default([]),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const prof = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, args.userId)).limit(1);
      if (!prof[0]) throw new Error("Primero crea tu perfil profesional.");
      await assertAccountActive(db, args.userId);
      const [s] = await db
        .insert(schema.services)
        .values({
          profileId: prof[0].id, title: args.title, description: args.description, price: args.price, billingType: args.billingType, deliveryTime: args.deliveryTime,
          tiers: JSON.stringify(args.tiers), extras: JSON.stringify(args.extras),
        })
        .returning({ id: schema.services.id });
      await notifySupplySearches(db, prof[0], ctx);
      ctx.invalidateQueries();
      return { id: s!.id };
    },
  }),

  updateService: defineAction({
    description: "Edits one of the professional's own services: base data (including fixed vs hourly billing) plus its tiered packages and extras.",
    request: z.object({
      userId: z.number().int().positive(),
      serviceId: z.number().int().positive(),
      title: z.string().trim().min(5).max(140),
      description: z.string().trim().max(800),
      price: z.number().int().min(0).max(10000000),
      billingType: z.enum(["fixed", "hourly"]).default("fixed"),
      deliveryTime: z.string().trim().max(80),
      tiers: z.array(tierShape).max(3).default([]),
      extras: z.array(extraShape).max(6).default([]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const prof = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, args.userId)).limit(1);
      const svc = await db.select().from(schema.services).where(eq(schema.services.id, args.serviceId)).limit(1);
      if (!prof[0] || !svc[0] || svc[0].profileId !== prof[0].id) throw new Error("Servicio no encontrado.");
      if (svc[0].deletedAt) throw new Error("Este proyecto ya fue eliminado.");
      await assertAccountActive(db, args.userId);
      await db
        .update(schema.services)
        .set({
          title: args.title, description: args.description, price: args.price, billingType: args.billingType, deliveryTime: args.deliveryTime,
          tiers: JSON.stringify(args.tiers), extras: JSON.stringify(args.extras),
        })
        .where(eq(schema.services.id, args.serviceId));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  setServiceActive: defineAction({
    description: "Activates or pauses one of the professional's own services.",
    request: z.object({
      userId: z.number().int().positive(),
      serviceId: z.number().int().positive(),
      active: z.boolean(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const prof = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, args.userId)).limit(1);
      const svc = await db.select().from(schema.services).where(eq(schema.services.id, args.serviceId)).limit(1);
      if (!prof[0] || !svc[0] || svc[0].profileId !== prof[0].id) throw new Error("Servicio no encontrado.");
      if (svc[0].deletedAt) throw new Error("Este proyecto ya fue eliminado.");
      await assertAccountActive(db, args.userId);
      await db.update(schema.services).set({ active: args.active }).where(eq(schema.services.id, args.serviceId));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  deleteService: defineAction({
    description: "Soft-deletes one of the professional's own projects (services): it leaves the marketplace and the owner's list, but its contracts, conversations and reviews keep working. Blocked while the project has live contracts.",
    request: z.object({
      userId: z.number().int().positive(),
      serviceId: z.number().int().positive(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const prof = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, args.userId)).limit(1);
      const svc = await db.select().from(schema.services).where(eq(schema.services.id, args.serviceId)).limit(1);
      if (!prof[0] || !svc[0] || svc[0].profileId !== prof[0].id) throw new Error("Servicio no encontrado.");
      if (svc[0].deletedAt) throw new Error("Este proyecto ya fue eliminado.");
      await assertAccountActive(db, args.userId);
      // Live contracts still need this project: pending payment,
      // paid, in progress, delivered, refund requested or disputed.
      // Only terminal contracts (completed / cancelled / refunded)
      // let the project go.
      const live = await db
        .select({ id: schema.contracts.id })
        .from(schema.contracts)
        .where(and(eq(schema.contracts.serviceId, args.serviceId), inArray(schema.contracts.status, ["pending_payment", "paid", "in_progress", "delivered", "refund_requested", "disputed"])))
        .limit(1);
      if (live[0]) throw new Error("No se puede eliminar: este proyecto tiene contrataciones activas. Termínalas o cancélalas primero desde Mis contrataciones.");
      await db
        .update(schema.services)
        .set({ deletedAt: new Date(), active: false })
        .where(eq(schema.services.id, args.serviceId));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  myServices: defineAction({
    description: "Lists all services (active and paused) on the professional's own profile.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({ services: z.array(serviceShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const prof = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, args.userId)).limit(1);
      if (!prof[0]) return { services: [] };
      const rows = await db.select().from(schema.services).where(and(eq(schema.services.profileId, prof[0].id), isNull(schema.services.deletedAt))).orderBy(desc(schema.services.id));
      return { services: rows.map(toService) };
    },
  }),

  // ---------- requests (demanda) ----------

  createRequest: defineAction({
    description: "Publishes a free service request (demanda) to the KYVA marketplace.",
    request: z.object({
      clientId: z.number().int().positive(),
      title: z.string().trim().min(10).max(160),
      category: z.string().trim().min(2).max(60),
      specialty: z.string().trim().max(80).default(""),
      description: z.string().trim().min(20).max(2000),
      budget: z.number().int().min(0).max(100000000).default(0),
      location: z.string().trim().max(120).default(""),
      country: z.string().trim().max(60).default("México"),
      modality: z.enum(["presencial", "remoto", "ambos"]).default("ambos"),
      urgency: z.enum(["baja", "media", "alta"]).default("media"),
      desiredDate: z.string().trim().max(20).default(""),
    }),
    response: z.object({ id: z.number(), matchedProfessionals: z.number() }),
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.clientId);
      await enforceRateLimit(db, `user:${args.clientId}`, "create_request", 10, 60);
      const [r] = await db
        .insert(schema.requests)
        .values({
          clientId: args.clientId,
          title: args.title,
          category: args.category,
          specialty: args.specialty,
          description: args.description,
          budget: args.budget,
          location: args.location,
          country: args.country.trim() || "México",
          modality: args.modality,
          urgency: args.urgency,
          desiredDate: args.desiredDate,
        })
        .returning({ id: schema.requests.id });
      // Smart matching: notify professionals in the same category —
      // suspended professionals are never matched or notified.
      const allMatches = await db.select().from(schema.profiles).where(eq(schema.profiles.category, args.category));
      const matchUsers = allMatches.length > 0
        ? await db.select().from(schema.users).where(inArray(schema.users.id, allMatches.map((m) => m.userId)))
        : [];
      const suspendedMatch = new Set(matchUsers.filter((u) => u.status === "suspended").map((u) => u.id));
      const matches = allMatches.filter((m) => !suspendedMatch.has(m.userId));
      for (const m of matches) {
        if (m.userId !== args.clientId) {
          await notifyUser(ctx, db, m.userId, "request_match", `Nueva solicitud en ${args.category}: “${args.title}”.`, `request:${r!.id}`, { kind: "request_match", subject: "Nueva solicitud en KYVA", bodyText: `Nueva solicitud en ${args.category}: “${args.title}”.` });
        }
      }
      // Saved-search alerts: professionals who saved a matching demand
      // search (specialty + city) get their alert too.
      const reqRow = (await db.select().from(schema.requests).where(eq(schema.requests.id, r!.id)).limit(1))[0];
      if (reqRow) await notifyDemandSearches(db, reqRow, ctx);
      const client = (await db.select().from(schema.users).where(eq(schema.users.id, args.clientId)).limit(1))[0];
      await notifyKyvaForm(ctx, db, {
        form: "request",
        sourceId: r!.id,
        subject: `[KYVA] Nueva solicitud: ${args.title}`,
        bodyText: [
          "Se publicó una solicitud nueva en el marketplace de KYVA AGENCY.",
          "",
          `Título: ${args.title}`,
          `Categoría: ${args.category}${args.specialty ? ` · ${args.specialty}` : ""}`,
          `Cliente: ${client?.name ?? ""} (${client?.email ?? ""})`,
          `Presupuesto: $${args.budget.toLocaleString("es-MX")} MXN`,
          `Ubicación: ${args.location || "—"} · ${args.country}`,
          `Modalidad: ${args.modality} · Urgencia: ${args.urgency}`,
          "",
          "Descripción:",
          args.description,
        ].join("\n"),
        replyTo: client?.email,
      });
      // The requester gets their own confirmation too — in-app + email
      // (best-effort, never blocking the publication): what was
      // published, the budget, and how many professionals were
      // notified, so they know what comes next.
      await bestEffort("createRequest client confirmation", () =>
        notifyUser(ctx, db, args.clientId, "request", `Tu solicitud “${args.title}” ya está publicada en KYVA. Avisamos a ${matches.length} profesional${matches.length === 1 ? "" : "es"} de ${args.category}: te llegarán sus propuestas aquí y por correo.`, `request:${r!.id}`, {
          kind: "request_published",
          subject: "Tu solicitud ya está publicada en KYVA",
          bodyText: `Tu solicitud “${args.title}” ya está publicada en KYVA.\n\nCategoría: ${args.category}${args.specialty ? ` · ${args.specialty}` : ""}\nPresupuesto: ${args.budget > 0 ? `$${args.budget.toLocaleString("es-MX")} MXN` : "a cotizar"}\nUbicación: ${args.location || "—"}\n\nAvisamos a ${matches.length} profesional${matches.length === 1 ? "" : "es"} de ${args.category}. Cuando te envíen una propuesta, te avisaremos aquí y por correo. Puedes ver tu solicitud y sus propuestas en KYVA → Mis solicitudes.`,
          subjectEn: "Your request is now published on KYVA",
          bodyTextEn: `Your request "${args.title}" is now published on KYVA.\n\nCategory: ${args.category}${args.specialty ? ` · ${args.specialty}` : ""}\nBudget: ${args.budget > 0 ? `$${args.budget.toLocaleString("es-MX")} MXN` : "to be quoted"}\nLocation: ${args.location || "—"}\n\nWe notified ${matches.length} professional${matches.length === 1 ? "" : "s"} in ${args.category}. When you receive a proposal, we will let you know here and by email. You can see your request and its proposals in KYVA → My requests.`,
          sourceId: r!.id,
        }),
      );
      ctx.invalidateQueries();
      return { id: r!.id, matchedProfessionals: matches.length };
    },
  }),

  listRequests: defineAction({
    description: "Lists open marketplace requests, optionally filtered by category, country, text or modality (opportunities for professionals).",
    request: z.object({
      category: z.string().trim().max(60).default(""),
      country: z.string().trim().max(60).default(""),
      query: z.string().trim().max(120).default(""),
      modality: z.enum(["", "presencial", "remoto", "ambos"]).default(""),
    }),
    response: z.object({ requests: z.array(requestShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      const rows = await db
        .select()
        .from(schema.requests)
        .where(eq(schema.requests.status, "open"))
        .orderBy(desc(schema.requests.id));
      // Suspended accounts are out of the public marketplace: their
      // open requests leave the public board too, not just profiles.
      const userRows = await db.select().from(schema.users);
      const suspendedIds = new Set(userRows.filter((u) => u.status === "suspended").map((u) => u.id));
      const q = args.query.trim();
      const ctry = normalizeText(args.country);
      const filtered = rows.filter((r) => {
        if (suspendedIds.has(r.clientId)) return false;
        if (args.category && r.category !== args.category) return false;
        if (ctry && normalizeText(r.country) !== ctry) return false;
        if (args.modality && r.modality !== args.modality && r.modality !== "ambos") return false;
        if (q && !textMatches(`${r.title} ${r.description} ${r.specialty} ${r.location} ${r.country}`, q)) return false;
        return true;
      });
      return { requests: await Promise.all(filtered.map((r) => toRequest(db, r))) };
    },
  }),

  myRequests: defineAction({
    description: "Lists the client's own published requests with their status.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({ requests: z.array(requestShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.requests)
        .where(and(eq(schema.requests.clientId, args.userId), ne(schema.requests.status, "removed")))
        .orderBy(desc(schema.requests.id));
      return { requests: await Promise.all(rows.map((r) => toRequest(db, r))) };
    },
  }),

  setRequestStatus: defineAction({
    description: "Closes or reopens one of the client's own requests.",
    request: z.object({
      userId: z.number().int().positive(),
      requestId: z.number().int().positive(),
      status: z.enum(["open", "closed"]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.requests).where(eq(schema.requests.id, args.requestId)).limit(1);
      if (!rows[0] || rows[0].clientId !== args.userId) throw new Error("Solicitud no encontrada.");
      if (rows[0].status === "removed") throw new Error("Esta solicitud fue eliminada y ya no se puede reabrir.");
      await assertAccountActive(db, args.userId);
      await db.update(schema.requests).set({ status: args.status }).where(eq(schema.requests.id, args.requestId));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  deleteRequest: defineAction({
    description: "Soft-deletes one of the client's own requests (status removed): it leaves the board and the owner's list, but its proposals, conversations and contracts stay intact. Blocked while the request has live contracts.",
    request: z.object({
      userId: z.number().int().positive(),
      requestId: z.number().int().positive(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.requests).where(eq(schema.requests.id, args.requestId)).limit(1);
      if (!rows[0] || rows[0].clientId !== args.userId) throw new Error("Solicitud no encontrada.");
      if (rows[0].status === "removed") throw new Error("Esta solicitud ya fue eliminada.");
      await assertAccountActive(db, args.userId);
      // Live contracts (born from an accepted proposal of this
      // request) still need it: pending payment, paid, in progress,
      // delivered, refund requested or disputed. Only terminal
      // contracts (completed / cancelled / refunded) let it go.
      const live = await db
        .select({ id: schema.contracts.id })
        .from(schema.contracts)
        .innerJoin(schema.proposals, eq(schema.proposals.id, schema.contracts.proposalId))
        .where(and(eq(schema.proposals.requestId, args.requestId), inArray(schema.contracts.status, ["pending_payment", "paid", "in_progress", "delivered", "refund_requested", "disputed"])))
        .limit(1);
      if (live[0]) throw new Error("No se puede eliminar: esta solicitud tiene contrataciones activas. Termínalas o cancélalas primero desde Mis contrataciones.");
      await db.update(schema.requests).set({ status: "removed" }).where(eq(schema.requests.id, args.requestId));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  updateRequest: defineAction({
    description: "Edits one of the client's own requests while it is still open (before any proposal is accepted): title, category, specialty, description, budget, location, country, modality, urgency and desired date. A request already in contracting or closed keeps its agreed terms and can no longer be rewritten.",
    request: z.object({
      userId: z.number().int().positive(),
      requestId: z.number().int().positive(),
      title: z.string().trim().min(10).max(160),
      category: z.string().trim().min(2).max(60),
      specialty: z.string().trim().max(80).default(""),
      description: z.string().trim().min(20).max(2000),
      budget: z.number().int().min(0).max(100000000).default(0),
      location: z.string().trim().max(120).default(""),
      country: z.string().trim().max(60).default("México"),
      modality: z.enum(["presencial", "remoto", "ambos"]).default("ambos"),
      urgency: z.enum(["baja", "media", "alta"]).default("media"),
      desiredDate: z.string().trim().max(20).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.requests).where(eq(schema.requests.id, args.requestId)).limit(1);
      const req = rows[0];
      if (!req || req.clientId !== args.userId) throw new Error("Solicitud no encontrada.");
      await assertAccountActive(db, args.userId);
      if (req.status !== "open") {
        throw new Error("Solo puedes editar una solicitud abierta. Esta ya está en contratación o cerrada: sus condiciones forman parte de lo acordado y no se pueden reescribir; si necesitas otro servicio, publica una solicitud nueva.");
      }
      await db
        .update(schema.requests)
        .set({
          title: args.title,
          category: args.category,
          specialty: args.specialty,
          description: args.description,
          budget: args.budget,
          location: args.location,
          country: args.country.trim() || "México",
          modality: args.modality,
          urgency: args.urgency,
          desiredDate: args.desiredDate,
        })
        .where(eq(schema.requests.id, req.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),


  getRequest: defineAction({
    description: "Returns one request with all its proposals (for the owner) or the viewer's own proposal.",
    request: z.object({
      requestId: z.number().int().positive(),
      viewerId: z.number().int().min(0).default(0),
    }),
    response: z.object({
      request: requestShape,
      proposals: z.array(proposalShape),
      myProposal: proposalShape.nullable(),
      attachments: z.array(attachmentShape),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.requests).where(eq(schema.requests.id, args.requestId)).limit(1);
      if (!rows[0]) throw new Error("Esta solicitud ya no está disponible.");
      const request = await toRequest(db, rows[0]);
      // A suspended client's request is invisible by direct URL to
      // everyone except its owner and KYVA ADMIN.
      if (request.clientSuspended && args.viewerId !== request.clientId) {
        const viewer = args.viewerId > 0
          ? (await db.select().from(schema.users).where(eq(schema.users.id, args.viewerId)).limit(1))[0]
          : undefined;
        if (!viewer || viewer.accountType !== "admin") {
          throw new Error("Esta solicitud ya no está disponible.");
        }
      }
      const propRows = await db
        .select()
        .from(schema.proposals)
        .where(eq(schema.proposals.requestId, args.requestId))
        .orderBy(desc(schema.proposals.id));
      const all = await Promise.all(propRows.map((p) => toProposal(db, p, ctx)));
      const isOwner = args.viewerId === request.clientId;
      const mine = all.find((p) => p.professionalId === args.viewerId) ?? null;
      const attRows = await db
        .select()
        .from(schema.requestAttachments)
        .where(eq(schema.requestAttachments.requestId, args.requestId))
        .orderBy(asc(schema.requestAttachments.id));
      return {
        request,
        proposals: isOwner ? all : [],
        myProposal: mine,
        attachments: await Promise.all(attRows.map((r) => toAttachment(ctx, r))),
      };
    },
  }),

  // ---------- request attachments (0043) ----------
  // Context files on a request (image, video or PDF, max 5): the
  // client attaches them so professionals quote with more than a
  // description. Same storage and anti-disguise rules as chat
  // documents — magic-byte validation, unguessable blob key — and the
  // table only holds metadata plus that key.

  uploadRequestAttachment: defineAction({
    description: "Uploads one context file (image, video or PDF) to one of the client's own open requests. Max 5 files per request.",
    request: z.object({
      userId: z.number().int().positive(),
      requestId: z.number().int().positive(),
      file: z.object({
        dataBase64: z.string().min(100).max(42_000_000),
        mimeType: z.string().min(3).max(80),
        fileName: z.string().max(160).default(""),
      }),
    }),
    response: z.object({ attachment: attachmentShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const reqRows = await db.select().from(schema.requests).where(eq(schema.requests.id, args.requestId)).limit(1);
      const req = reqRows[0];
      if (!req || req.clientId !== args.userId) throw new Error("Solicitud no encontrada.");
      await assertAccountActive(db, args.userId);
      if (req.status !== "open") throw new Error("Solo puedes agregar archivos a una solicitud abierta.");
      const existing = await db.select().from(schema.requestAttachments).where(eq(schema.requestAttachments.requestId, args.requestId));
      if (existing.length >= MAX_REQUEST_ATTACHMENTS) throw new Error("Esta solicitud ya tiene el máximo de 5 archivos.");
      const mime = args.file.mimeType;
      let kind: string;
      let bytes: Uint8Array;
      let fileName: string;
      if (mime.startsWith("image/")) {
        bytes = decodeImageUpload(args.file.dataBase64, mime);
        kind = "image";
        fileName = sanitizeUploadFileName(args.file.fileName || `archivo.${mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" : "webp"}`);
      } else if (mime.startsWith("video/")) {
        bytes = decodeVideoUpload(args.file.dataBase64, mime);
        kind = "video";
        fileName = sanitizeUploadFileName(args.file.fileName || `archivo.${mime === "video/mp4" ? "mp4" : mime === "video/webm" ? "webm" : "mov"}`);
      } else if (mime === "application/pdf") {
        const doc = decodeDocumentUpload(args.file.dataBase64, mime, args.file.fileName || "documento.pdf");
        bytes = doc.bytes;
        kind = "pdf";
        fileName = doc.fileName;
      } else {
        throw new Error("Solo puedes subir imágenes (JPG, PNG, WebP), videos (MP4, WebM, MOV) o PDF.");
      }
      const blobKey = unguessableBlobKey("request-attachments", args.userId, kind);
      await ctx.blobs.put(blobKey, bytes, { contentType: mime });
      const [row] = await db
        .insert(schema.requestAttachments)
        .values({ requestId: args.requestId, userId: args.userId, kind, fileName, mimeType: mime, sizeBytes: bytes.length, blobKey })
        .returning();
      ctx.invalidateQueries();
      return { attachment: await toAttachment(ctx, row!) };
    },
  }),

  deleteRequestAttachment: defineAction({
    description: "Deletes one of the client's own request attachments (the unguessable blob key becomes unreachable with the row).",
    request: z.object({
      userId: z.number().int().positive(),
      attachmentId: z.number().int().positive(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.requestAttachments).where(eq(schema.requestAttachments.id, args.attachmentId)).limit(1);
      const att = rows[0];
      if (!att || att.userId !== args.userId) throw new Error("Archivo no encontrado.");
      await assertAccountActive(db, args.userId);
      const reqRows = await db.select().from(schema.requests).where(eq(schema.requests.id, att.requestId)).limit(1);
      if (!reqRows[0] || reqRows[0].status !== "open") throw new Error("Solo puedes quitar archivos de una solicitud abierta.");
      await db.delete(schema.requestAttachments).where(eq(schema.requestAttachments.id, args.attachmentId));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  listRequestAttachments: defineAction({
    description: "Lists the context files of one request, oldest first (visible to anyone who can view the request).",
    request: z.object({ requestId: z.number().int().positive() }),
    response: z.object({ attachments: z.array(attachmentShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.requestAttachments)
        .where(eq(schema.requestAttachments.requestId, args.requestId))
        .orderBy(asc(schema.requestAttachments.id));
      return { attachments: await Promise.all(rows.map((r) => toAttachment(ctx, r))) };
    },
  }),

  // ---------- proposals ----------

  sendProposal: defineAction({
    description: "Sends a priced proposal (cotización) from a professional to a client's request. Requires KYVA PROFESSIONAL.",
    request: z.object({
      professionalId: z.number().int().positive(),
      requestId: z.number().int().positive(),
      serviceName: z.string().trim().min(3).max(140),
      description: z.string().trim().max(1000).default(""),
      scope: z.string().trim().min(10).max(1500),
      price: z.number().int().min(1).max(100000000),
      deliveryTime: z.string().trim().max(80).default(""),
      deliverables: z.string().trim().max(500).default(""),
      terms: z.string().trim().max(500).default(""),
      // Optional extra PDF (quote, portfolio, supporting document,
      // max 10 MB): the requester downloads it from the proposal card.
      pdf: z.object({
        dataBase64: z.string().min(100).max(14_000_000),
        mimeType: z.string().min(3).max(80),
        fileName: z.string().max(160).default(""),
      }).optional(),
    }),
    response: z.object({ id: z.number() }),
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.professionalId);
      await enforceRateLimit(db, `user:${args.professionalId}`, "send_proposal", 20, 60);
      const sub = await hasSidePlan(db, args.professionalId, "professional");
      if (!sub) throw new Error("Necesitas KYVA PROFESSIONAL activo para enviar propuestas.");
      const reqRows = await db.select().from(schema.requests).where(eq(schema.requests.id, args.requestId)).limit(1);
      const req = reqRows[0];
      if (!req || req.status !== "open") throw new Error("Esta solicitud ya no acepta propuestas.");
      if (await isSuspended(db, req.clientId)) {
        throw new Error("El cliente de esta solicitud está suspendido: no se pueden enviar propuestas mientras su cuenta siga suspendida.");
      }
      if (req.clientId === args.professionalId) throw new Error("No puedes enviar una propuesta a tu propia solicitud.");
      const dup = await db
        .select()
        .from(schema.proposals)
        .where(and(eq(schema.proposals.requestId, args.requestId), eq(schema.proposals.professionalId, args.professionalId)))
        .limit(1);
      if (dup.length > 0) throw new Error("Ya enviaste una propuesta a esta solicitud.");
      let pdfBlobKey = "";
      let pdfFileName = "";
      let pdfMimeType = "";
      let pdfSizeBytes = 0;
      if (args.pdf) {
        if (args.pdf.mimeType !== "application/pdf") throw new Error("El archivo extra de la propuesta debe ser un PDF.");
        const doc = decodeDocumentUpload(args.pdf.dataBase64, args.pdf.mimeType, args.pdf.fileName || "documento.pdf");
        pdfBlobKey = unguessableBlobKey("proposal-pdfs", args.professionalId, "pdf");
        await ctx.blobs.put(pdfBlobKey, doc.bytes, { contentType: "application/pdf" });
        pdfFileName = doc.fileName;
        pdfMimeType = "application/pdf";
        pdfSizeBytes = doc.bytes.length;
      }
      const [p] = await db
        .insert(schema.proposals)
        .values({
          requestId: args.requestId,
          professionalId: args.professionalId,
          serviceName: args.serviceName,
          description: args.description,
          scope: args.scope,
          price: args.price,
          deliveryTime: args.deliveryTime,
          deliverables: args.deliverables,
          terms: args.terms,
          pdfBlobKey,
          pdfFileName,
          pdfMimeType,
          pdfSizeBytes,
        })
        .returning({ id: schema.proposals.id });
      // Notifications are side effects, never the main effect (QA B-1):
      // the proposal row above is already persisted — a contended
      // notify must not turn this into a 500 that makes the
      // professional retry into the duplicate guard.
      await bestEffort("sendProposal notify", () =>
        notifyUser(ctx, db, req.clientId, "proposal", `Recibiste una propuesta de $${args.price.toLocaleString("es-MX")} MXN para “${req.title}”.`, `request:${args.requestId}`, { kind: "proposal", subject: "Nueva propuesta en KYVA", bodyText: `Recibiste una propuesta de $${args.price.toLocaleString("es-MX")} MXN para “${req.title}”.` }));
      const proUser = (await db.select().from(schema.users).where(eq(schema.users.id, args.professionalId)).limit(1))[0];
      const clientUser = (await db.select().from(schema.users).where(eq(schema.users.id, req.clientId)).limit(1))[0];
      await bestEffort("sendProposal form email", () =>
        notifyKyvaForm(ctx, db, {
          form: "proposal",
          sourceId: p!.id,
          subject: `[KYVA] Nueva propuesta de ${moneyFmt(args.price)} para “${req.title}”`,
          bodyText: [
            "Un profesional envió una propuesta (cotización) a una solicitud de KYVA AGENCY.",
            "",
            `Solicitud: ${req.title} (cliente: ${clientUser?.name ?? ""} · ${clientUser?.email ?? ""})`,
            `Profesional: ${proUser?.name ?? ""} (${proUser?.email ?? ""})`,
            `Servicio: ${args.serviceName}`,
            `Precio: ${moneyFmt(args.price)}`,
            `Tiempo de entrega: ${args.deliveryTime || "—"}`,
            "",
            "Alcance:",
            args.scope,
            "",
            "Entregables:",
            args.deliverables || "—",
          ].join("\n"),
          replyTo: proUser?.email,
        }));
      ctx.invalidateQueries();
      return { id: p!.id };
    },
  }),

  myProposals: defineAction({
    description: "Lists proposals the professional has sent, with the request title and status.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      proposals: z.array(proposalShape.extend({ requestTitle: z.string(), requestStatus: z.string() })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.proposals)
        .where(eq(schema.proposals.professionalId, args.userId))
        .orderBy(desc(schema.proposals.id));
      const out = [];
      for (const p of rows) {
        const base = await toProposal(db, p, ctx);
        const req = await db.select().from(schema.requests).where(eq(schema.requests.id, p.requestId)).limit(1);
        out.push({ ...base, requestTitle: req[0]?.title ?? "", requestStatus: req[0]?.status ?? "" });
      }
      return { proposals: out };
    },
  }),

  respondProposal: defineAction({
    description: "Client accepts, rejects or requests changes on a proposal. Accepting creates the contract and the KYVA CONNECT conversation.",
    request: z.object({
      userId: z.number().int().positive(),
      proposalId: z.number().int().positive(),
      action: z.enum(["accept", "reject", "changes"]),
      // Free one-click clauses recorded on the contract when accepting.
      includeNda: z.boolean().default(false),
      ipTransfer: z.boolean().default(false),
    }),
    response: z.object({ contractId: z.number().nullable(), conversationId: z.number().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.proposals).where(eq(schema.proposals.id, args.proposalId)).limit(1);
      const prop = rows[0];
      if (!prop) throw new Error("Propuesta no encontrada.");
      await assertAccountActive(db, args.userId);
      const reqRows = await db.select().from(schema.requests).where(eq(schema.requests.id, prop.requestId)).limit(1);
      const req = reqRows[0];
      if (!req || req.clientId !== args.userId) throw new Error("Solo el cliente dueño de la solicitud puede responder.");
      if (prop.status !== "sent" && prop.status !== "changes_requested") throw new Error("Esta propuesta ya fue respondida.");
      // Accepting or requesting changes on a suspended professional's
      // proposal would hire/pay someone who cannot work right now.
      // Rejecting stays allowed: it closes the loop cleanly.
      if (args.action !== "reject" && (await isSuspended(db, prop.professionalId))) {
        throw new Error("El profesional de esta propuesta está suspendido: no se puede aceptar ni pedir cambios mientras su cuenta siga suspendida. Puedes rechazarla si ya no te interesa.");
      }
      // One request, one hire: once a proposal was accepted the
      // request left the board (in_progress) and its terms became a
      // contract. Accepting a second proposal in silence would spawn
      // a parallel contract the client never clearly chose; a second
      // hire needs its own request, where its terms are explicit.
      if (args.action === "accept" && req.status !== "open") {
        throw new Error("Esta solicitud ya tiene una propuesta aceptada y está en contratación. Si quieres contratar a otro profesional, publica una solicitud nueva para esa contratación.");
      }
      if (args.action === "reject") {
        await db.update(schema.proposals).set({ status: "rejected" }).where(eq(schema.proposals.id, prop.id));
        await notifyUser(ctx, db, prop.professionalId, "proposal", `Tu propuesta para “${req.title}” fue rechazada.`, `request:${prop.requestId}`, { kind: "proposal", subject: "Nueva propuesta en KYVA", bodyText: `Tu propuesta para “${req.title}” fue rechazada.` });
        ctx.invalidateQueries();
        return { contractId: null, conversationId: null };
      }
      if (args.action === "changes") {
        await db.update(schema.proposals).set({ status: "changes_requested" }).where(eq(schema.proposals.id, prop.id));
        await notifyUser(ctx, db, prop.professionalId, "proposal", `El cliente pidió cambios en tu propuesta para “${req.title}”. Escríbele por KYVA CONNECT.`, `request:${prop.requestId}`, { kind: "proposal", subject: "Nueva propuesta en KYVA", bodyText: `El cliente pidió cambios en tu propuesta para “${req.title}”. Escríbele por KYVA CONNECT.` });
        ctx.invalidateQueries();
        return { contractId: null, conversationId: null };
      }
      await db.update(schema.proposals).set({ status: "accepted" }).where(eq(schema.proposals.id, prop.id));
      await db.update(schema.requests).set({ status: "in_progress" }).where(eq(schema.requests.id, req.id));
      const scopeParts = [prop.scope];
      if (args.includeNda) scopeParts.push("Cláusula KYVA incluida sin costo: acuerdo de confidencialidad (NDA) — ambas partes se obligan a no divulgar la información compartida durante esta contratación.");
      if (args.ipTransfer) scopeParts.push("Cláusula KYVA incluida sin costo: la propiedad intelectual del trabajo entregado se cede al cliente al confirmarse el pago.");
      const [contract] = await db
        .insert(schema.contracts)
        .values({
          proposalId: prop.id,
          clientId: req.clientId,
          professionalId: prop.professionalId,
          title: prop.serviceName,
          scope: scopeParts.filter(Boolean).join("\n"),
          amount: prop.price,
          status: "pending_payment",
          includeNda: args.includeNda,
          ipTransfer: args.ipTransfer,
          // NDA con firma de ambas partes (migración 0042): todo
          // contrato nuevo lo exige, sin excepción por tipo.
          ndaRequired: true,
        })
        .returning({ id: schema.contracts.id });
      const [conv] = await db
        .insert(schema.conversations)
        .values({ clientId: req.clientId, professionalId: prop.professionalId, requestId: req.id, contractId: contract!.id })
        .returning({ id: schema.conversations.id });
      await notifyUser(ctx, db, prop.professionalId, "contract", `Tu propuesta fue aceptada: se creó la contratación “${prop.serviceName}” por $${prop.price.toLocaleString("es-MX")} MXN.`, `contract:${contract!.id}`, { kind: "contract", subject: "Novedades en tu contratación de KYVA", bodyText: `Tu propuesta fue aceptada: se creó la contratación “${prop.serviceName}” por $${prop.price.toLocaleString("es-MX")} MXN.` });
      // The client accepted it but got no confirmation of their own:
      // what was created, what it costs, and that payment is next.
      await bestEffort("respondProposal client confirmation", () =>
        notifyUser(ctx, db, args.userId, "contract", `Aceptaste la propuesta de “${prop.serviceName}” por $${prop.price.toLocaleString("es-MX")} MXN: se creó tu contratación. Ahora paga para que el profesional empiece.`, `contract:${contract!.id}`, {
          kind: "contract",
          subject: "Tu contratación en KYVA quedó creada",
          bodyText: `Aceptaste la propuesta de “${prop.serviceName}” por $${prop.price.toLocaleString("es-MX")} MXN: se creó tu contratación.\n\nQué sigue: paga la contratación desde KYVA → Mis contrataciones. Tu dinero queda protegido con KYVA ESCROW: el profesional recibe su pago solo cuando apruebes la entrega. Ya puedes escribirle por KYVA CONNECT.`,
          subjectEn: "Your KYVA contract is created",
          bodyTextEn: `You accepted the proposal for "${prop.serviceName}" for $${prop.price.toLocaleString("es-MX")} MXN: your contract is created.\n\nWhat comes next: pay for the contract from KYVA → My contracts. Your money is protected with KYVA ESCROW: the professional is paid only when you approve the delivery. You can already write to them on KYVA CONNECT.`,
          sourceId: contract!.id,
        }),
      );
      ctx.invalidateQueries();
      return { contractId: contract!.id, conversationId: conv!.id };
    },
  }),

  hireService: defineAction({
    description: "Hires a published service directly: creates a pending-payment contract and a conversation with the professional. The price can come from a chosen package tier plus selected extras; the free one-click NDA and IP-assignment clauses are recorded on the contract.",
    request: z.object({
      clientId: z.number().int().positive(),
      serviceId: z.number().int().positive(),
      tierIndex: z.number().int().min(-1).max(2).default(-1), // -1 = base price
      extraIndexes: z.array(z.number().int().min(0).max(5)).max(6).default([]),
      includeNda: z.boolean().default(false),
      ipTransfer: z.boolean().default(false),
    }),
    response: z.object({ contractId: z.number(), conversationId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.clientId);
      const svc = await db.select().from(schema.services).where(eq(schema.services.id, args.serviceId)).limit(1);
      if (!svc[0] || !svc[0].active) throw new Error("Este servicio ya no está disponible.");
      const prof = await db.select().from(schema.profiles).where(eq(schema.profiles.id, svc[0].profileId)).limit(1);
      if (!prof[0]) throw new Error("Perfil no encontrado.");
      if (prof[0].userId === args.clientId) throw new Error("No puedes contratar tu propio servicio.");
      // A suspended professional is out of the marketplace: their
      // services cannot be hired even through a saved direct link.
      const proUser = await db.select().from(schema.users).where(eq(schema.users.id, prof[0].userId)).limit(1);
      if (!proUser[0] || proUser[0].status !== "active") throw new Error("Este profesional no está disponible en este momento.");
      // Price composition is recomputed server-side from the stored
      // tiers/extras — the client only names indexes, never amounts.
      const tiers = parseTiers(svc[0].tiers);
      const extras = parseExtras(svc[0].extras);
      let amount = svc[0].price;
      let title = svc[0].title;
      const scopeParts: string[] = [svc[0].description];
      if (args.tierIndex >= 0) {
        const tier = tiers[args.tierIndex];
        if (!tier) throw new Error("Ese paquete ya no está disponible.");
        amount = tier.price;
        title = `${svc[0].title} · ${tier.name}`;
        scopeParts.push(`Paquete ${tier.name}${tier.deliveryTime ? ` — ${tier.deliveryTime}` : ""}${tier.features ? `: ${tier.features}` : ""}`);
      }
      const chosenExtras = [...new Set(args.extraIndexes)].map((i) => extras[i]).filter((e): e is ServiceExtra => !!e);
      if (chosenExtras.length > 0) {
        amount += chosenExtras.reduce((a, e) => a + e.price, 0);
        scopeParts.push(`Extras incluidos: ${chosenExtras.map((e) => `${e.name} (${moneyFmt(e.price)})`).join(", ")}.`);
      }
      if (args.includeNda) scopeParts.push("Cláusula KYVA incluida sin costo: acuerdo de confidencialidad (NDA) — ambas partes se obligan a no divulgar la información compartida durante esta contratación.");
      if (args.ipTransfer) scopeParts.push("Cláusula KYVA incluida sin costo: la propiedad intelectual del trabajo entregado se cede al cliente al confirmarse el pago.");
      // Servicio POR HORA: el contrato nace activo (sin pago anticipado):
      // el profesional registra su tiempo con el temporizador, envía el
      // registro semanal y el cliente lo aprueba y lo paga semana a
      // semana con el mismo reparto 95/5. Paquetes y extras no aplican.
      const isHourly = svc[0].billingType === "hourly";
      if (isHourly) {
        scopeParts.push(`Contrato por hora: tarifa pactada de ${moneyFmt(svc[0].price)} por hora trabajada. El tiempo se registra con el temporizador de KYVA (o captura manual) y se cobra por registro semanal aprobado por el cliente.`);
      }
      const [contract] = await db
        .insert(schema.contracts)
        .values({
          clientId: args.clientId,
          professionalId: prof[0].userId,
          serviceId: svc[0].id,
          title: isHourly ? svc[0].title : title,
          scope: scopeParts.filter(Boolean).join("\n"),
          amount: isHourly ? 0 : amount,
          billingType: isHourly ? "hourly" : "fixed",
          hourlyRateMxn: isHourly ? svc[0].price : 0,
          status: isHourly ? "in_progress" : "pending_payment",
          includeNda: args.includeNda,
          ipTransfer: args.ipTransfer,
          // NDA con firma de ambas partes (migración 0042): todo
          // contrato nuevo lo exige, sin excepción por tipo.
          ndaRequired: true,
        })
        .returning({ id: schema.contracts.id });
      const [conv] = await db
        .insert(schema.conversations)
        .values({ clientId: args.clientId, professionalId: prof[0].userId, contractId: contract!.id })
        .returning({ id: schema.conversations.id });
      await notifyUser(ctx, db, prof[0].userId, "contract", isHourly
        ? `Nueva contratación POR HORA: “${svc[0].title}” a ${moneyFmt(svc[0].price)} por hora. Ya puedes registrar tu tiempo con el temporizador en Mis contrataciones.`
        : `Nueva contratación directa: “${title}” por ${moneyFmt(amount)}.`, `contract:${contract!.id}`, { kind: "contract", subject: "Novedades en tu contratación de KYVA", bodyText: isHourly
        ? `Nueva contratación POR HORA: “${svc[0].title}” a ${moneyFmt(svc[0].price)} por hora. Ya puedes registrar tu tiempo con el temporizador en Mis contrataciones.`
        : `Nueva contratación directa: “${title}” por ${moneyFmt(amount)}.` });
      // The client hired directly but got no confirmation of their own:
      // what was created, what it costs, and that payment is next.
      // (Captured locals: the closure below loses the svc[0] narrowing.)
      const svcTitle = svc[0].title;
      const svcPrice = svc[0].price;
      await bestEffort("hireService client confirmation", () =>
        notifyUser(ctx, db, args.clientId, "contract", isHourly
          ? `Contrataste “${svcTitle}” por hora a ${moneyFmt(svcPrice)} por hora: se creó tu contratación. Ahora paga para empezar.`
          : `Contrataste “${title}” por ${moneyFmt(amount)}: se creó tu contratación. Ahora paga para que el profesional empiece.`, `contract:${contract!.id}`, {
          kind: "contract",
          subject: "Tu contratación en KYVA quedó creada",
          bodyText: isHourly
            ? `Contrataste “${svcTitle}” por hora a ${moneyFmt(svcPrice)} por hora: se creó tu contratación.\n\nQué sigue: paga la contratación desde KYVA → Mis contrataciones. Tu dinero queda protegido con KYVA ESCROW. Ya puedes escribirle por KYVA CONNECT.`
            : `Contrataste “${title}” por ${moneyFmt(amount)}: se creó tu contratación.\n\nQué sigue: paga la contratación desde KYVA → Mis contrataciones. Tu dinero queda protegido con KYVA ESCROW: el profesional recibe su pago solo cuando apruebes la entrega. Ya puedes escribirle por KYVA CONNECT.`,
          subjectEn: "Your KYVA contract is created",
          bodyTextEn: isHourly
            ? `You hired "${svcTitle}" by the hour at ${moneyFmt(svcPrice)} per hour: your contract is created.\n\nWhat comes next: pay for the contract from KYVA → My contracts. Your money is protected with KYVA ESCROW. You can already write to them on KYVA CONNECT.`
            : `You hired "${title}" for ${moneyFmt(amount)}: your contract is created.\n\nWhat comes next: pay for the contract from KYVA → My contracts. Your money is protected with KYVA ESCROW: the professional is paid only when you approve the delivery. You can already write to them on KYVA CONNECT.`,
          sourceId: contract!.id,
        }),
      );
      ctx.invalidateQueries();
      return { contractId: contract!.id, conversationId: conv!.id };
    },
  }),

  // ---------- KYVA CONNECT (chat) ----------

  startConversation: defineAction({
    description: "Opens (or reuses) a KYVA CONNECT conversation between a client and a professional. Reusing an existing work conversation (born from a contract or a request) is always allowed for its own two participants; reusing a DIRECT conversation still requires this pair's own paid contract. CREATING one is gated: from a request it requires the professional's live proposal on it, and a brand-new direct conversation requires the requesting client's own paid contract with that provider first (the default consultation or any portfolio item) — another client's purchase never counts.",
    request: z.object({
      clientId: z.number().int().positive(),
      professionalId: z.number().int().positive(),
      requestId: z.number().int().min(0).default(0),
    }),
    response: z.object({ conversationId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (args.clientId === args.professionalId) throw new Error("No puedes iniciar una conversación contigo mismo.");
      await assertAccountActive(db, args.clientId);
      await assertCounterpartyActive(db, args.professionalId);
      await enforceRateLimit(db, `user:${args.clientId}`, "start_conversation", 30, 60);
      const existing = await db
        .select()
        .from(schema.conversations)
        .where(and(eq(schema.conversations.clientId, args.clientId), eq(schema.conversations.professionalId, args.professionalId)))
        .orderBy(desc(schema.conversations.id));
      const match = existing.find((c) => (args.requestId > 0 ? c.requestId === args.requestId : c.requestId === null)) ?? existing[0];
      if (match) {
        // Work channels (born from a contract or from a request with a
        // live proposal) are reusable by their own two participants.
        // A DIRECT conversation (no contract, no request behind it)
        // is handed out only when THIS pair has its own paid contract:
        // without one it falls through to the creation gate below,
        // which rejects it — a direct conversation is never unlocked
        // by another client's purchase from the same professional.
        const isDirect = match.requestId === null && match.contractId === null;
        if (!isDirect || (await pairHasPaidContract(db, args.clientId, args.professionalId))) {
          return { conversationId: match.id };
        }
      }
      // A NEW conversation is born through exactly one of two doors:
      // a request whose professional already sent a live proposal, or
      // a direct door that only a paid contract with this provider
      // opens. Anything else is rejected here, on the server.
      if (args.requestId > 0) {
        const reqRows = await db.select().from(schema.requests).where(eq(schema.requests.id, args.requestId)).limit(1);
        const req = reqRows[0];
        if (!req || req.clientId !== args.clientId) throw new Error("Solicitud no encontrada.");
        const props = await db
          .select()
          .from(schema.proposals)
          .where(and(eq(schema.proposals.requestId, req.id), eq(schema.proposals.professionalId, args.professionalId)));
        if (!props.some((p) => p.status === "sent" || p.status === "changes_requested" || p.status === "accepted")) {
          throw new Error("La conversación de una solicitud se abre cuando el profesional ya te envió una propuesta.");
        }
      } else if (!(await pairHasPaidContract(db, args.clientId, args.professionalId))) {
        throw new Error("Para escribirle a este proveedor primero contrata su asesoría o algún servicio de su portafolio: en cuanto tu pago se confirme, podrás escribirle de inmediato.");
      }
      const [conv] = await db
        .insert(schema.conversations)
        .values({
          clientId: args.clientId,
          professionalId: args.professionalId,
          requestId: args.requestId > 0 ? args.requestId : null,
        })
        .returning({ id: schema.conversations.id });
      ctx.invalidateQueries();
      return { conversationId: conv!.id };
    },
  }),

  listConversations: defineAction({
    description: "Lists the user's KYVA CONNECT conversations with the other party, last message and unread count.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      conversations: z.array(
        z.object({
          id: z.number(),
          otherId: z.number(),
          otherName: z.string(),
          otherAvatarUrl: z.string(),
          otherHeadline: z.string(),
          lastMessage: z.string(),
          // True when the newest message is E2EE ciphertext: the
          // preview must never render (or leak) the raw ciphertext, so
          // the client shows a lock label instead of a text preview.
          lastEncrypted: z.boolean(),
          lastKind: z.string(),
          // True when the newest visible message was deleted for
          // everyone: the preview shows "Mensaje eliminado", never
          // stale content.
          lastDeletedForAll: z.boolean(),
          lastAt: z.string(),
          unread: z.number(),
          contractId: z.number().nullable(),
          otherSuspended: z.boolean(),
          // Real presence of the other party: online = seen in the
          // last 120 s; lastSeenAt = ISO time of their last heartbeat
          // (null = never seen, shown as "Ausente").
          otherOnline: z.boolean(),
          otherLastSeenAt: z.string().nullable(),
          // True when the viewer archived this chat: it leaves the
          // inbox for the "Archivados" section (nothing is deleted).
          // Deleted chats never reach this list at all.
          archived: z.boolean(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const convs = await db
        .select()
        .from(schema.conversations)
        .where(or(eq(schema.conversations.clientId, args.userId), eq(schema.conversations.professionalId, args.userId)))
        .orderBy(desc(schema.conversations.id));
      const states = await db
        .select()
        .from(schema.conversationStates)
        .where(eq(schema.conversationStates.userId, args.userId));
      const stateByConv = new Map(states.map((s) => [s.conversationId, s]));
      const out = [];
      for (const c of convs) {
        const state = stateByConv.get(c.id);
        // Deleted for this user: out of the inbox entirely (the other
        // participant's list is untouched — their state is their own).
        if (state?.deletedAt) continue;
        const otherId = c.clientId === args.userId ? c.professionalId : c.clientId;
        const other = await db.select().from(schema.users).where(eq(schema.users.id, otherId)).limit(1);
        const prof = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, otherId)).limit(1);
        const msgs = await db
          .select()
          .from(schema.messages)
          .where(eq(schema.messages.conversationId, c.id))
          .orderBy(desc(schema.messages.id));
        // Messages this user hid "for me" never count as the last
        // message or as unread; a message deleted for everyone still
        // occupies its slot as a tombstone.
        const visible = msgs.filter((m) => !parseDeletedFor(m.deletedForUserIds).includes(args.userId));
        const last = visible[0];
        const lastDeletedForAll = !!last && last.deletedForAllAt !== null;
        out.push({
          id: c.id,
          otherId,
          otherName: other[0]?.name ?? "",
          otherAvatarUrl: other[0] ? await blobUrl(ctx, other[0].avatarBlobKey) : "",
          otherHeadline: prof[0]?.headline ?? "",
          // Call cards and voice notes render from their kind, never
          // from the body: the preview shows "Llamada / Videollamada"
          // or "Mensaje de voz" instead of the encrypted label's
          // (or the encrypted transcript's) lock placeholder.
          lastMessage: last && !lastDeletedForAll && last.kind !== "call" && last.kind !== "voice" && last.kind !== "location" && !last.body.startsWith("e2ee1:") ? last.body : "",
          lastEncrypted: !!last && !lastDeletedForAll && last.kind !== "call" && last.kind !== "voice" && last.kind !== "location" && last.body.startsWith("e2ee1:"),
          lastKind: last?.kind ?? "text",
          lastDeletedForAll,
          lastAt: (last?.createdAt ?? c.createdAt).toISOString(),
          unread: visible.filter((m) => m.senderId !== args.userId && m.readAt === null && m.deletedForAllAt === null).length,
          contractId: c.contractId ?? null,
          otherSuspended: other[0]?.status === "suspended",
          otherOnline: other[0] ? presenceOf(other[0]).online : false,
          otherLastSeenAt: other[0] ? presenceOf(other[0]).lastSeenAt : null,
          archived: !!state?.archivedAt,
        });
      }
      out.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
      return { conversations: out };
    },
  }),

  getMessages: defineAction({
    description: "Returns a conversation's messages and marks the other party's messages as read. Also reports whether the viewer may send under the KYVA CONNECT access rule (live contract or proposal, paid contract between the pair, or membership fallback); when a direct conversation is locked for lack of a purchase it also returns the provider's shop (profile id + portfolio) so the client can buy and unlock it.",
    request: z.object({
      conversationId: z.number().int().positive(),
      userId: z.number().int().positive(),
    }),
    response: z.object({
      messages: z.array(
        z.object({
          id: z.number(),
          senderId: z.number(),
          body: z.string(),
          mine: z.boolean(),
          read: z.boolean(),
          createdAt: z.string(),
          // Card/media metadata (the body stays E2EE ciphertext):
          // kind text | image | service | charge; imageUrl for image
          // messages; payload fields for offer/charge cards; edited
          // marks a message the sender changed after sending.
          kind: z.string(),
          imageUrl: z.string(),
          // Voice-note media (kind "voice"): the clip's playback URL
          // and its duration in seconds from the payload; the body
          // stays the E2EE-encrypted live transcript.
          audioUrl: z.string(),
          voiceDurationSec: z.number(),
          // Document media (kind "document"): the download URL and the
          // file name, size and MIME type from the payload; the body
          // stays the E2EE-encrypted file name.
          fileUrl: z.string(),
          fileName: z.string(),
          fileSize: z.number(),
          fileMime: z.string(),
          edited: z.boolean(),
          // True when the sender deleted this message for everyone:
          // the row survives only as a tombstone ("Mensaje eliminado")
          // for both sides — body, payload and attachments are gone.
          deletedForAll: z.boolean(),
          serviceId: z.number(),
          serviceTitle: z.string(),
          servicePrice: z.number(),
          contractId: z.number(),
          chargeAmount: z.number(),
          chargeStatus: z.string(),
          // Project definition on a charge card (kind "charge"): the
          // optional scope, deliverables and delivery date the
          // professional sent with the project, from the payload.
          chargeScope: z.string(),
          chargeDeliverables: z.string(),
          chargeDeliveryDate: z.string(),
          // Call-card metadata (kind "call"): the payload JSON carries
          // the call's id, kind, live outcome and duration, plus the
          // conference id once the post-call summary exists.
          callId: z.number(),
          callKind: z.string(),
          callOutcome: z.string(),
          callDurationSec: z.number(),
          conferenceId: z.number(),
          // Location-card metadata (kind "location"): the place
          // label, its address and the Google Maps URL, from the
          // payload; the body stays the E2EE-encrypted label.
          locationLabel: z.string(),
          locationAddress: z.string(),
          locationMapsUrl: z.string(),
        }),
      ),
      otherName: z.string(),
      otherAvatarUrl: z.string(),
      otherId: z.number(),
      // The other participant's E2EE public key (ECDH P-256 JWK JSON,
      // empty until they publish one from their device). The client
      // derives the conversation key locally; message bodies stored in
      // the database are AES-GCM ciphertext the server cannot read.
      peerPublicKey: z.string(),
      canSend: z.boolean(),
      needsPlan: z.string(),
      // Why the conversation is open or locked: contract | proposal |
      // purchase | membership | purchase_required | plan_required.
      accessReason: z.string(),
      // True when this is a direct conversation locked because the
      // client has not bought anything from this provider yet. The
      // shop fields below feed the in-chat buy panel (empty otherwise).
      needsPurchase: z.boolean(),
      shopProfileId: z.number(),
      shopServices: z.array(
        z.object({
          id: z.number(),
          title: z.string(),
          price: z.number(),
          deliveryTime: z.string(),
        }),
      ),
      contractId: z.number().nullable(),
      // True when the other participant is suspended: the thread is
      // read-only (banner + disabled composer) until reactivation.
      otherSuspended: z.boolean(),
      // Real presence of the other participant (see heartbeat):
      // online = seen in the last 120 s; lastSeenAt = ISO time of
      // their last heartbeat (null = never seen → "Ausente").
      otherOnline: z.boolean(),
      otherLastSeenAt: z.string().nullable(),
      // The viewer's own state for this chat (archive / delete are
      // per-user): the thread shows the matching banner and offers to
      // unarchive / restore.
      archived: z.boolean(),
      deleted: z.boolean(),
      // The viewer's side of this conversation: only the professional
      // side may send KYVA PAY charges from inside the chat.
      myRole: z.enum(["client", "professional"]),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const convs = await db.select().from(schema.conversations).where(eq(schema.conversations.id, args.conversationId)).limit(1);
      const conv = convs[0];
      if (!conv || (conv.clientId !== args.userId && conv.professionalId !== args.userId)) {
        throw new Error("Conversación no encontrada.");
      }
      const otherId = conv.clientId === args.userId ? conv.professionalId : conv.clientId;
      const other = await db.select().from(schema.users).where(eq(schema.users.id, otherId)).limit(1);
      const myState = await getConversationState(db, args.userId, conv.id);
      const allMsgs = await db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.conversationId, conv.id))
        .orderBy(schema.messages.id);
      // Messages this viewer hid "for me" are gone from their thread;
      // messages deleted for everyone stay as tombstones (flagged
      // below) so both sides see that something was removed, and
      // where. Tombstones are never marked read: there is nothing to
      // read in them anymore.
      const msgs = allMsgs.filter((m) => !parseDeletedFor(m.deletedForUserIds).includes(args.userId));
      for (const m of msgs) {
        if (m.senderId !== args.userId && m.readAt === null && m.deletedForAllAt === null) {
          await db.update(schema.messages).set({ readAt: new Date() }).where(eq(schema.messages.id, m.id));
        }
      }
      // The KYVA CONNECT access rule (shared with every send path):
      // live contract or proposal, a paid contract between the pair,
      // or the membership fallback for closed work channels. A direct
      // conversation without a purchase is read-only.
      const access = await conversationAccess(db, conv, args.userId);
      const canSend = access.canSend;
      const needsPlan = access.reason === "plan_required" ? access.needsPlan : "";
      const needsPurchase = access.reason === "purchase_required";
      // When a direct conversation is locked for lack of a purchase,
      // ship the provider's shop so the client can unlock the chat
      // from right here: profile id + the active portfolio, in the
      // same order the public profile shows (first = the default
      // consultation).
      let shopProfileId = 0;
      let shopServices: Array<{ id: number; title: string; price: number; deliveryTime: string }> = [];
      if (needsPurchase) {
        const prof = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, conv.professionalId)).limit(1);
        if (prof[0]) {
          shopProfileId = prof[0].id;
          const svcs = await db
            .select()
            .from(schema.services)
            .where(and(eq(schema.services.profileId, prof[0].id), eq(schema.services.active, true)))
            .orderBy(desc(schema.services.id));
          shopServices = svcs.map((s) => ({ id: s.id, title: s.title, price: s.price, deliveryTime: s.deliveryTime }));
        }
      }
      const outMessages = [];
      for (const m of msgs) {
        let payload: Record<string, unknown> = {};
        if (m.payload) {
          try { payload = JSON.parse(m.payload) as Record<string, unknown>; } catch { payload = {}; }
        }
        let chargeStatus = "";
        const payloadContractId = typeof payload.contractId === "number" ? payload.contractId : 0;
        if (m.kind === "charge" && payloadContractId > 0) {
          const cRows = await db.select().from(schema.contracts).where(eq(schema.contracts.id, payloadContractId)).limit(1);
          chargeStatus = cRows[0]?.status ?? "";
        }
        outMessages.push({
          id: m.id,
          senderId: m.senderId,
          body: m.body,
          mine: m.senderId === args.userId,
          read: m.readAt !== null,
          createdAt: m.createdAt.toISOString(),
          kind: m.kind,
          imageUrl: m.kind === "image" ? await blobUrl(ctx, m.imageBlobKey) : "",
          audioUrl: m.kind === "voice" ? await blobUrl(ctx, m.audioBlobKey) : "",
          fileUrl: m.kind === "document" ? await blobUrl(ctx, m.fileBlobKey) : "",
          fileName: typeof payload.fileName === "string" ? payload.fileName : "",
          fileSize: typeof payload.fileSize === "number" ? payload.fileSize : 0,
          fileMime: typeof payload.mimeType === "string" ? payload.mimeType : "",
          voiceDurationSec: typeof payload.durationSec === "number" ? payload.durationSec : 0,
          edited: m.editedAt !== null,
          deletedForAll: m.deletedForAllAt !== null,
          serviceId: typeof payload.serviceId === "number" ? payload.serviceId : 0,
          serviceTitle: typeof payload.title === "string" ? payload.title : "",
          servicePrice: typeof payload.price === "number" ? payload.price : 0,
          contractId: payloadContractId,
          chargeAmount: typeof payload.amount === "number" ? payload.amount : 0,
          chargeStatus,
          chargeScope: typeof payload.scope === "string" ? payload.scope : "",
          chargeDeliverables: typeof payload.deliverables === "string" ? payload.deliverables : "",
          chargeDeliveryDate: typeof payload.deliveryDate === "string" ? payload.deliveryDate : "",
          callId: typeof payload.callId === "number" ? payload.callId : 0,
          callKind: typeof payload.callKind === "string" ? payload.callKind : "",
          callOutcome: typeof payload.outcome === "string" ? payload.outcome : "",
          callDurationSec: typeof payload.durationSec === "number" ? payload.durationSec : 0,
          conferenceId: typeof payload.conferenceId === "number" ? payload.conferenceId : 0,
          locationLabel: typeof payload.label === "string" ? payload.label : "",
          locationAddress: typeof payload.address === "string" ? payload.address : "",
          locationMapsUrl: typeof payload.mapsUrl === "string" ? payload.mapsUrl : "",
        });
      }
      return {
        messages: outMessages,
        otherName: other[0]?.name ?? "",
        otherAvatarUrl: other[0] ? await blobUrl(ctx, other[0].avatarBlobKey) : "",
        otherId,
        peerPublicKey: other[0]?.chatPublicKey ?? "",
        canSend,
        needsPlan,
        accessReason: access.reason,
        needsPurchase,
        shopProfileId,
        shopServices,
        contractId: conv.contractId ?? null,
        otherSuspended: other[0]?.status === "suspended",
        otherOnline: other[0] ? presenceOf(other[0]).online : false,
        otherLastSeenAt: other[0] ? presenceOf(other[0]).lastSeenAt : null,
        archived: !!myState?.archivedAt,
        deleted: !!myState?.deletedAt,
        myRole: conv.clientId === args.userId ? ("client" as const) : ("professional" as const),
      };
    },
  }),

  deleteMessage: defineAction({
    description: "Deletes a KYVA CONNECT message. Scope 'me': the message disappears from this user's view only — the other participant keeps it. Scope 'everyone': only the sender, only for text / image / document / voice / location messages — the server clears the E2EE ciphertext body, the payload and the image/audio/document blob keys and stamps the row as a tombstone, so both sides see 'Mensaje eliminado' and the content is gone. Charge / offer / call cards can never be deleted for everyone: they are the contract and call record both parties rely on. The server never reads message content to delete it.",
    request: z.object({
      messageId: z.number().int().positive(),
      userId: z.number().int().positive(),
      scope: z.enum(["me", "everyone"]),
    }),
    response: z.object({ ok: z.literal(true), scope: z.enum(["me", "everyone"]) }),
    async handler(ctx, args): Promise<{ ok: true; scope: "me" | "everyone" }> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.messages).where(eq(schema.messages.id, args.messageId)).limit(1);
      const m = rows[0];
      if (!m) throw new Error("Mensaje no encontrado.");
      const convRows = await db.select().from(schema.conversations).where(eq(schema.conversations.id, m.conversationId)).limit(1);
      const conv = convRows[0];
      if (!conv || (conv.clientId !== args.userId && conv.professionalId !== args.userId)) {
        throw new Error("Mensaje no encontrado.");
      }
      await assertAccountActive(db, args.userId);
      if (args.scope === "everyone") {
        if (m.senderId !== args.userId) {
          throw new Error("Solo puedes borrar para todos tus propios mensajes. Los mensajes de la otra persona solo los puedes borrar para ti.");
        }
        if (!DELETE_FOR_EVERYONE_KINDS.has(m.kind)) {
          throw new Error("Las tarjetas de cobro, ofertas y llamadas son el registro de la contratación: solo se pueden borrar para ti, la otra persona las conserva.");
        }
        if (m.deletedForAllAt !== null) return { ok: true as const, scope: "everyone" as const };
        // The ciphertext and its attachments stop being available:
        // body + payload cleared, blob keys cleared (blobs deleted
        // best-effort — an unreferenced key is unrecoverable anyway).
        if (m.imageBlobKey) {
          try { await ctx.blobs.delete(m.imageBlobKey); } catch { /* best-effort */ }
        }
        if (m.audioBlobKey) {
          try { await ctx.blobs.delete(m.audioBlobKey); } catch { /* best-effort */ }
        }
        if (m.fileBlobKey) {
          try { await ctx.blobs.delete(m.fileBlobKey); } catch { /* best-effort */ }
        }
        await db
          .update(schema.messages)
          .set({ body: "", payload: "", imageBlobKey: "", audioBlobKey: "", fileBlobKey: "", deletedForAllAt: new Date() })
          .where(eq(schema.messages.id, m.id));
      } else {
        const ids = parseDeletedFor(m.deletedForUserIds);
        if (!ids.includes(args.userId)) {
          ids.push(args.userId);
          await db
            .update(schema.messages)
            .set({ deletedForUserIds: JSON.stringify(ids) })
            .where(eq(schema.messages.id, m.id));
        }
      }
      ctx.invalidateQueries();
      return { ok: true as const, scope: args.scope };
    },
  }),

  archiveChat: defineAction({
    description: "Archives a KYVA CONNECT conversation for this user only: it leaves the inbox for the 'Archivados' section and nothing is deleted. A new message from either side brings it back to the inbox automatically.",
    request: z.object({
      conversationId: z.number().int().positive(),
      userId: z.number().int().positive(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const convRows = await db.select().from(schema.conversations).where(eq(schema.conversations.id, args.conversationId)).limit(1);
      const conv = convRows[0];
      if (!conv || (conv.clientId !== args.userId && conv.professionalId !== args.userId)) {
        throw new Error("Conversación no encontrada.");
      }
      await assertAccountActive(db, args.userId);
      await upsertConversationState(db, args.userId, args.conversationId, { archivedAt: new Date() });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  unarchiveChat: defineAction({
    description: "Returns an archived KYVA CONNECT conversation to the inbox for this user.",
    request: z.object({
      conversationId: z.number().int().positive(),
      userId: z.number().int().positive(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const convRows = await db.select().from(schema.conversations).where(eq(schema.conversations.id, args.conversationId)).limit(1);
      const conv = convRows[0];
      if (!conv || (conv.clientId !== args.userId && conv.professionalId !== args.userId)) {
        throw new Error("Conversación no encontrada.");
      }
      await assertAccountActive(db, args.userId);
      await upsertConversationState(db, args.userId, args.conversationId, { archivedAt: null });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  deleteChat: defineAction({
    description: "Deletes a KYVA CONNECT conversation for this user only, after confirmation in the client: its history hides for this user and it leaves the inbox; the other participant keeps everything. Protection: when the pair has an active contract or pending payments/escrow, the delete is downgraded to a hide (protected: true) — the chat leaves the inbox but the history stays reachable from Mis contrataciones and Admin's records, because contracts, charge cards and receipts are evidence. A new message from either side reopens a deleted or hidden chat.",
    request: z.object({
      conversationId: z.number().int().positive(),
      userId: z.number().int().positive(),
    }),
    response: z.object({ ok: z.literal(true), protected: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: true; protected: boolean }> {
      const db = ctx.db<typeof schema>();
      const convRows = await db.select().from(schema.conversations).where(eq(schema.conversations.id, args.conversationId)).limit(1);
      const conv = convRows[0];
      if (!conv || (conv.clientId !== args.userId && conv.professionalId !== args.userId)) {
        throw new Error("Conversación no encontrada.");
      }
      await assertAccountActive(db, args.userId);
      const isProtected = await chatHasPendingObligations(db, conv);
      await upsertConversationState(db, args.userId, args.conversationId, {
        deletedAt: new Date(),
        deleteProtected: isProtected,
      });
      ctx.invalidateQueries();
      return { ok: true as const, protected: isProtected };
    },
  }),

  restoreChat: defineAction({
    description: "Restores a KYVA CONNECT conversation this user deleted or hid, back to the inbox with its full history (the other participant's copy was never touched).",
    request: z.object({
      conversationId: z.number().int().positive(),
      userId: z.number().int().positive(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const convRows = await db.select().from(schema.conversations).where(eq(schema.conversations.id, args.conversationId)).limit(1);
      const conv = convRows[0];
      if (!conv || (conv.clientId !== args.userId && conv.professionalId !== args.userId)) {
        throw new Error("Conversación no encontrada.");
      }
      await assertAccountActive(db, args.userId);
      await upsertConversationState(db, args.userId, args.conversationId, { deletedAt: null, deleteProtected: false });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  sendMessage: defineAction({
    description: "Sends a KYVA CONNECT message. The conversation must be open under the access rule: a live contract or proposal behind it, a paid contract between the pair (direct conversations unlock ONLY this way — a membership never opens a direct chat), or the membership fallback for closed work channels. The body arrives already encrypted end-to-end by the sender's device (AES-GCM ciphertext, prefix e2ee1:) and is stored verbatim — the server cannot read it.",
    request: z.object({
      conversationId: z.number().int().positive(),
      senderId: z.number().int().positive(),
      body: z.string().trim().min(1).max(2000),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      // One shared gate for every send path (participant, active
      // account, access rule, 20-messages-per-minute anti-spam).
      const conv = await assertCanSendMessage(db, args.conversationId, args.senderId);
      const [m] = await db
        .insert(schema.messages)
        .values({ conversationId: conv.id, senderId: args.senderId, body: args.body })
        .returning({ id: schema.messages.id });
      // A new message reopens an archived or deleted chat for both sides.
      await reopenConversation(db, conv.id);
      const otherId = conv.clientId === args.senderId ? conv.professionalId : conv.clientId;
      await notifyUser(ctx, db, otherId, "message", "Tienes un mensaje nuevo en KYVA CONNECT.", `chat:${args.conversationId}`, { kind: "chat_unread", subject: "Tienes mensajes sin leer en KYVA CONNECT", bodyText: "Tienes un mensaje nuevo en KYVA CONNECT.", sourceId: args.conversationId, dedupHours: 6 });
      ctx.invalidateQueries();
      return { id: m!.id };
    },
  }),

  editMessage: defineAction({
    description: "Edits one of the sender's own KYVA CONNECT messages: the new E2EE ciphertext replaces the stored body, edited_at is stamped, and both participants converge on their next poll — including from a new device, because the restored key pair decrypts the same history.",
    request: z.object({
      messageId: z.number().int().positive(),
      userId: z.number().int().positive(),
      body: z.string().trim().min(1).max(4000),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.messages).where(eq(schema.messages.id, args.messageId)).limit(1);
      const m = rows[0];
      if (!m || m.senderId !== args.userId) throw new Error("Mensaje no encontrado.");
      if (m.deletedForAllAt !== null) throw new Error("Este mensaje fue eliminado para todos y ya no se puede editar.");
      if (m.kind === "image") throw new Error("Las fotos no se pueden editar; envía una nueva si quieres cambiarla.");
      if (m.kind === "document") throw new Error("Los documentos no se pueden editar; envía uno nuevo si quieres cambiarlo.");
      if (m.kind === "location") throw new Error("Las ubicaciones no se pueden editar; comparte una nueva si quieres corregirla.");
      await assertAccountActive(db, args.userId);
      // Editing is writing: a read-only conversation (e.g. a direct
      // chat still waiting for the client's first purchase) rejects
      // edits with the same lock error as sends.
      const convRows = await db.select().from(schema.conversations).where(eq(schema.conversations.id, m.conversationId)).limit(1);
      const conv = convRows[0];
      if (!conv) throw new Error("Conversación no encontrada.");
      const access = await conversationAccess(db, conv, args.userId);
      if (!access.canSend) throw chatLockedError(conv, args.userId, access);
      await db
        .update(schema.messages)
        .set({ body: args.body, editedAt: new Date() })
        .where(eq(schema.messages.id, m.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  sendChatImage: defineAction({
    description: "Sends a photo inside a KYVA CONNECT conversation: the (already client-cropped) image is validated by magic bytes and stored as an owned blob; the optional caption travels E2EE-encrypted in the body, exactly like a text message.",
    request: z.object({
      conversationId: z.number().int().positive(),
      senderId: z.number().int().positive(),
      body: z.string().max(4000).default(""),
      dataBase64: z.string().min(100).max(8_000_000),
      mimeType: z.string().max(40),
    }),
    response: z.object({ id: z.number(), imageUrl: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const conv = await assertCanSendMessage(db, args.conversationId, args.senderId);
      const bytes = decodeImageUpload(args.dataBase64, args.mimeType);
      const key = unguessableBlobKey("chat", args.senderId, `conversation-${conv.id}`);
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      const [m] = await db
        .insert(schema.messages)
        .values({ conversationId: conv.id, senderId: args.senderId, body: args.body, kind: "image", imageBlobKey: key })
        .returning({ id: schema.messages.id });
      // A new message reopens an archived or deleted chat for both sides.
      await reopenConversation(db, conv.id);
      const otherId = conv.clientId === args.senderId ? conv.professionalId : conv.clientId;
      await notifyUser(ctx, db, otherId, "message", "Te enviaron una foto en KYVA CONNECT.", `chat:${args.conversationId}`, { kind: "chat_unread", subject: "Tienes mensajes sin leer en KYVA CONNECT", bodyText: "Te enviaron una foto en KYVA CONNECT.", sourceId: args.conversationId, dedupHours: 6 });
      ctx.invalidateQueries();
      return { id: m!.id, imageUrl: await blobUrl(ctx, key) };
    },
  }),

  sendChatDocument: defineAction({
    description: "Sends a document inside a KYVA CONNECT conversation: the file is validated by magic bytes against its declared type (PDF, Word, Excel, PowerPoint, TXT or ZIP only — executables and scripts are rejected) and stored as an owned blob under an unguessable key, exactly like a chat photo. The file name, size and MIME type ride in the payload JSON; the body holds the E2EE-encrypted file name as the card's label, like every other card kind.",
    request: z.object({
      conversationId: z.number().int().positive(),
      senderId: z.number().int().positive(),
      body: z.string().max(4000).default(""),
      dataBase64: z.string().min(1).max(13_500_000),
      mimeType: z.string().max(100),
      fileName: z.string().trim().min(1).max(120),
    }),
    response: z.object({ id: z.number(), fileUrl: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const conv = await assertCanSendMessage(db, args.conversationId, args.senderId);
      const { bytes, fileName } = decodeDocumentUpload(args.dataBase64, args.mimeType, args.fileName);
      const key = unguessableBlobKey("chat-doc", args.senderId, `conversation-${conv.id}`);
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      const payload = JSON.stringify({ fileName, fileSize: bytes.length, mimeType: args.mimeType });
      const [m] = await db
        .insert(schema.messages)
        .values({ conversationId: conv.id, senderId: args.senderId, body: args.body, kind: "document", fileBlobKey: key, payload })
        .returning({ id: schema.messages.id });
      // A new message reopens an archived or deleted chat for both sides.
      await reopenConversation(db, conv.id);
      const otherId = conv.clientId === args.senderId ? conv.professionalId : conv.clientId;
      await notifyUser(ctx, db, otherId, "message", "Te enviaron un documento en KYVA CONNECT.", `chat:${args.conversationId}`, { kind: "chat_unread", subject: "Tienes mensajes sin leer en KYVA CONNECT", bodyText: "Te enviaron un documento en KYVA CONNECT.", sourceId: args.conversationId, dedupHours: 6 });
      ctx.invalidateQueries();
      return { id: m!.id, fileUrl: await blobUrl(ctx, key) };
    },
  }),

  sendChatVoice: defineAction({
    description: "Sends a voice note inside a KYVA CONNECT conversation: the clip the sender's browser recorded is validated by magic bytes against its declared audio format and stored as an owned blob. The body carries the E2EE-encrypted LIVE transcript produced while recording — transcription is opt-in per note (the consent panel names the browser's own speech service, e.g. Google in Chrome, as the recipient of the audio before anything is sent there), so the body is empty when the sender records voice-only or their browser cannot transcribe; the resulting transcript is readable only by the two participants, exactly like a text message; the clip duration rides in the payload.",
    request: z.object({
      conversationId: z.number().int().positive(),
      senderId: z.number().int().positive(),
      body: z.string().max(8000).default(""),
      dataBase64: z.string().min(100).max(6_000_000),
      mimeType: z.string().max(40),
      durationSec: z.number().int().min(1).max(300),
    }),
    response: z.object({ id: z.number(), audioUrl: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const conv = await assertCanSendMessage(db, args.conversationId, args.senderId);
      const bytes = decodeAudioUpload(args.dataBase64, args.mimeType);
      const key = unguessableBlobKey("chat-voice", args.senderId, `conversation-${conv.id}`);
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      const payload = JSON.stringify({ durationSec: args.durationSec });
      const [m] = await db
        .insert(schema.messages)
        .values({ conversationId: conv.id, senderId: args.senderId, body: args.body, kind: "voice", audioBlobKey: key, payload })
        .returning({ id: schema.messages.id });
      // A new message reopens an archived or deleted chat for both sides.
      await reopenConversation(db, conv.id);
      const otherId = conv.clientId === args.senderId ? conv.professionalId : conv.clientId;
      await notifyUser(ctx, db, otherId, "message", "Te enviaron un mensaje de voz en KYVA CONNECT.", `chat:${args.conversationId}`, { kind: "chat_unread", subject: "Tienes mensajes sin leer en KYVA CONNECT", bodyText: "Te enviaron un mensaje de voz en KYVA CONNECT.", sourceId: args.conversationId, dedupHours: 6 });
      ctx.invalidateQueries();
      return { id: m!.id, audioUrl: await blobUrl(ctx, key) };
    },
  }),

  sendChatOffer: defineAction({
    description: "Sends one of the sender's own published services as an offer card inside a KYVA CONNECT conversation. The card's public data (title, price, delivery time) is stored as payload; the body carries the E2EE-encrypted label.",
    request: z.object({
      conversationId: z.number().int().positive(),
      senderId: z.number().int().positive(),
      serviceId: z.number().int().positive(),
      body: z.string().trim().min(1).max(4000),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const conv = await assertCanSendMessage(db, args.conversationId, args.senderId);
      const prof = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, args.senderId)).limit(1);
      if (!prof[0]) throw new Error("Primero crea tu perfil profesional para ofrecer servicios.");
      const svc = await db
        .select()
        .from(schema.services)
        .where(and(eq(schema.services.id, args.serviceId), eq(schema.services.profileId, prof[0].id), eq(schema.services.active, true)))
        .limit(1);
      if (!svc[0]) throw new Error("Ese servicio ya no está disponible en tu portafolio.");
      const payload = JSON.stringify({
        serviceId: svc[0].id,
        title: svc[0].title,
        price: svc[0].price,
        deliveryTime: svc[0].deliveryTime,
      });
      const [m] = await db
        .insert(schema.messages)
        .values({ conversationId: conv.id, senderId: args.senderId, body: args.body, kind: "service", payload })
        .returning({ id: schema.messages.id });
      // A new message reopens an archived or deleted chat for both sides.
      await reopenConversation(db, conv.id);
      const otherId = conv.clientId === args.senderId ? conv.professionalId : conv.clientId;
      await notifyUser(ctx, db, otherId, "message", `Te ofrecieron un servicio en KYVA CONNECT: “${svc[0].title}”.`, `chat:${args.conversationId}`, { kind: "chat_unread", subject: "Tienes mensajes sin leer en KYVA CONNECT", bodyText: `Te ofrecieron un servicio en KYVA CONNECT: “${svc[0].title}”.`, sourceId: args.conversationId, dedupHours: 6 });
      ctx.invalidateQueries();
      return { id: m!.id };
    },
  }),

  sendChatCharge: defineAction({
    description: "The conversation's professional sends a complete project from inside the chat: creates a real pending-payment contract and a charge card message pointing at it. Title and amount are required; scope/description, deliverables and delivery date (YYYY-MM-DD) are optional and, when given, are stored on the contract and shown on the card so the project arrives fully defined. The client pays it through the normal KYVA PAY checkout (95/5 split applies); the card reads the contract's live status.",
    request: z.object({
      conversationId: z.number().int().positive(),
      senderId: z.number().int().positive(),
      title: z.string().trim().min(3).max(120),
      amount: z.number().int().min(1).max(10000000),
      scope: z.string().trim().max(1500).optional().default(""),
      deliverables: z.string().trim().max(1500).optional().default(""),
      deliveryDate: z.string().trim().max(10).optional().default(""),
      body: z.string().trim().min(1).max(4000),
    }),
    response: z.object({ id: z.number(), contractId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const conv = await assertCanSendMessage(db, args.conversationId, args.senderId);
      if (conv.professionalId !== args.senderId) {
        throw new Error("Solo el profesional de esta conversación puede enviar un cobro.");
      }
      await enforceRateLimit(db, `user:${args.senderId}`, "chat_charge", 20, 60);
      // The delivery date is only kept when it is a real YYYY-MM-DD
      // calendar date; anything else is dropped rather than stored.
      const deliveryDate = /^\d{4}-\d{2}-\d{2}$/.test(args.deliveryDate) && !Number.isNaN(new Date(`${args.deliveryDate}T00:00:00`).getTime()) ? args.deliveryDate : "";
      const [contract] = await db
        .insert(schema.contracts)
        .values({
          clientId: conv.clientId,
          professionalId: conv.professionalId,
          title: args.title,
          scope: args.scope || "Cobro enviado desde KYVA CONNECT.",
          deliverables: args.deliverables,
          deliveryDate,
          amount: args.amount,
          status: "pending_payment",
          // NDA con firma de ambas partes (migración 0042): todo
          // contrato nuevo lo exige, sin excepción por tipo.
          ndaRequired: true,
        })
        .returning({ id: schema.contracts.id });
      const payload = JSON.stringify({
        contractId: contract!.id,
        title: args.title,
        amount: args.amount,
        scope: args.scope,
        deliverables: args.deliverables,
        deliveryDate,
      });
      const [m] = await db
        .insert(schema.messages)
        .values({ conversationId: conv.id, senderId: args.senderId, body: args.body, kind: "charge", payload })
        .returning({ id: schema.messages.id });
      // A new message reopens an archived or deleted chat for both sides.
      await reopenConversation(db, conv.id);
      await notifyUser(ctx, db, conv.clientId, "contract", `Tienes un proyecto en KYVA CONNECT: “${args.title}” por $${args.amount.toLocaleString("es-MX")} MXN${deliveryDate ? `, con entrega el ${deliveryDate}` : ""}.`, `contract:${contract!.id}`, { kind: "contract", subject: "Novedades en tu contratación de KYVA", bodyText: `Tienes un proyecto en KYVA CONNECT: “${args.title}” por $${args.amount.toLocaleString("es-MX")} MXN${deliveryDate ? `, con entrega el ${deliveryDate}` : ""}.` });
      ctx.invalidateQueries();
      return { id: m!.id, contractId: contract!.id };
    },
  }),

  sendChatLocation: defineAction({
    description: "Shares a location inside a KYVA CONNECT conversation as a location card: the provider's sucursal / despacho / consultorio (its label, address and Google Maps link, e.g. the one saved on their profile) or a live position sent as coordinates, from which the server builds the Google Maps URL. Only Google Maps URLs are accepted, so a location card can never become a phishing shortcut. The label travels E2EE-encrypted in the body like every other card; the place data rides in the payload.",
    request: z.object({
      conversationId: z.number().int().positive(),
      senderId: z.number().int().positive(),
      body: z.string().trim().min(1).max(4000),
      label: z.string().trim().min(1).max(120),
      address: z.string().trim().max(240).default(""),
      mapsUrl: z.string().trim().max(600).default(""),
      lat: z.number().min(-90).max(90).optional(),
      lng: z.number().min(-180).max(180).optional(),
    }),
    response: z.object({ id: z.number(), mapsUrl: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const conv = await assertCanSendMessage(db, args.conversationId, args.senderId);
      await enforceRateLimit(db, `user:${args.senderId}`, "chat_location", 30, 60);
      let mapsUrl = args.mapsUrl;
      if (args.lat !== undefined && args.lng !== undefined) {
        mapsUrl = `https://www.google.com/maps/search/?api=1&query=${args.lat},${args.lng}`;
      }
      if (!mapsUrl || !isGoogleMapsUrl(mapsUrl)) {
        throw new Error("Comparte un enlace válido de Google Maps o usa tu ubicación actual.");
      }
      const payload = JSON.stringify({
        label: args.label,
        address: args.address,
        mapsUrl,
        lat: args.lat ?? null,
        lng: args.lng ?? null,
      });
      const [m] = await db
        .insert(schema.messages)
        .values({ conversationId: conv.id, senderId: args.senderId, body: args.body, kind: "location", payload })
        .returning({ id: schema.messages.id });
      // A new message reopens an archived or deleted chat for both sides.
      await reopenConversation(db, conv.id);
      const otherId = conv.clientId === args.senderId ? conv.professionalId : conv.clientId;
      await notifyUser(ctx, db, otherId, "message", `Te compartieron una ubicación en KYVA CONNECT: “${args.label}”.`, `chat:${args.conversationId}`, { kind: "chat_unread", subject: "Tienes mensajes sin leer en KYVA CONNECT", bodyText: `Te compartieron una ubicación en KYVA CONNECT: “${args.label}”.`, sourceId: args.conversationId, dedupHours: 6 });
      ctx.invalidateQueries();
      return { id: m!.id, mapsUrl };
    },
  }),

  markTourDone: defineAction({
    description: "Marks the new-user AI guided tour as finished or skipped for this account, so it is never offered again on any device.",
    request: z.object({ userId: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.users)
        .set({ tourCompletedAt: new Date() })
        .where(eq(schema.users.id, args.userId));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  getChatKeyBackup: defineAction({
    description: "Returns the account's password-wrapped KYVA CONNECT key backup bundle (ciphertext only — the server cannot unwrap it), so a device signing in with the account password can restore the same key pair and read the full history.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({ backup: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1);
      return { backup: rows[0]?.chatKeyBackup ?? "" };
    },
  }),

  saveChatKeyBackup: defineAction({
    description: "Stores the account's password-wrapped KYVA CONNECT key backup bundle. The bundle is AES-GCM ciphertext produced on the client with a PBKDF2 key derived from the account password; the server never sees the password or the private key.",
    request: z.object({
      userId: z.number().int().positive(),
      backup: z.string().min(10).max(20000),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await db
        .update(schema.users)
        .set({ chatKeyBackup: args.backup })
        .where(eq(schema.users.id, args.userId));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  // ---------- contracts & KYVA PAY ----------

  listContracts: defineAction({
    description: "Lists contracts where the user is client or professional (Mis contrataciones / gestión de clientes).",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      contracts: z.array(
        z.object({
          id: z.number(),
          title: z.string(),
          scope: z.string(),
          deliverables: z.string(),
          deliveryDate: z.string(),
          amount: z.number(),
          billingType: z.string(),
          hourlyRateMxn: z.number(),
          trackedSeconds: z.number(),
          earnedMxn: z.number(),
          status: z.string(),
          clientId: z.number(),
          clientName: z.string(),
          professionalId: z.number(),
          professionalName: z.string(),
          role: z.string(),
          hasReview: z.boolean(),
          paymentMode: z.string(),
          escrowStatus: z.string(),
          deliveredAt: z.string(),
          includeNda: z.boolean(),
          ipTransfer: z.boolean(),
          // NDA con firma (migración 0042): si el contrato lo exige
          // y en qué punto están las firmas (not_applicable en
          // contratos anteriores al NDA; pending / partial / signed).
          ndaRequired: z.boolean(),
          ndaStatus: z.string(),
          recurringPlanId: z.number(),
          referralDiscountMxn: z.number(),
          // Real refund state: the latest request row (pending /
          // approved / rejected + the recorded reason and decision note)
          // so both parties see what is happening without promises.
          refundStatus: z.string(),
          refundReason: z.string(),
          refundDecisionNote: z.string(),
          refundRequestedAt: z.string(),
          counterpartySuspended: z.boolean(),
          createdAt: z.string(),
          updatedAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      // KYVA ESCROW: fire every due 48 h auto-release before reading,
      // so the states shown are never stale.
      await processEscrowAutoReleases(db, ctx);
      const rows = await db
        .select()
        .from(schema.contracts)
        .where(or(eq(schema.contracts.clientId, args.userId), eq(schema.contracts.professionalId, args.userId)))
        .orderBy(desc(schema.contracts.id));
      // Firmas NDA de todos estos contratos en una sola consulta.
      const ndaByContract = await ndaSignaturesByContract(db, rows.map((c) => c.id));
      const out = [];
      for (const c of rows) {
        const client = await db.select().from(schema.users).where(eq(schema.users.id, c.clientId)).limit(1);
        const pro = await db.select().from(schema.users).where(eq(schema.users.id, c.professionalId)).limit(1);
        const rev = await db.select().from(schema.reviews).where(eq(schema.reviews.contractId, c.id)).limit(1);
        const pay = await db
          .select()
          .from(schema.payments)
          .where(and(eq(schema.payments.contractId, c.id), eq(schema.payments.kind, "service")))
          .orderBy(desc(schema.payments.id))
          .limit(1);
        // Tiempo ya registrado (sesiones cerradas) de un contrato por
        // hora y su importe ganado a la tarifa pactada.
        let trackedSeconds = 0;
        if (c.billingType === "hourly") {
          const entries = await db.select().from(schema.timeEntries).where(eq(schema.timeEntries.contractId, c.id));
          trackedSeconds = entries.filter((e) => e.endedAt !== null).reduce((a, e) => a + e.durationSec, 0);
        }
        const reqRow = await db
          .select()
          .from(schema.refundRequests)
          .where(eq(schema.refundRequests.contractId, c.id))
          .orderBy(desc(schema.refundRequests.id))
          .limit(1);
        out.push({
          id: c.id,
          title: c.title,
          scope: c.scope,
          deliverables: c.deliverables,
          deliveryDate: c.deliveryDate,
          amount: c.amount,
          billingType: c.billingType,
          hourlyRateMxn: c.hourlyRateMxn,
          trackedSeconds,
          earnedMxn: c.billingType === "hourly" ? hourlyAmountMxn(c.hourlyRateMxn, trackedSeconds) : 0,
          status: c.status,
          clientId: c.clientId,
          clientName: client[0]?.name ?? "",
          professionalId: c.professionalId,
          professionalName: pro[0]?.name ?? "",
          role: c.clientId === args.userId ? "client" : "professional",
          hasReview: rev.length > 0,
          paymentMode: c.paymentMode,
          escrowStatus: c.escrowStatus,
          deliveredAt: c.deliveredAt ? c.deliveredAt.toISOString() : "",
          includeNda: c.includeNda,
          ipTransfer: c.ipTransfer,
          ndaRequired: c.ndaRequired,
          ndaStatus: ndaStatusOf(c.ndaRequired, ndaByContract.get(c.id) ?? []),
          recurringPlanId: c.recurringPlanId ?? 0,
          referralDiscountMxn: pay[0]?.referralDiscountMxn ?? 0,
          refundStatus: reqRow[0]?.status ?? "",
          refundReason: reqRow[0]?.reason ?? "",
          refundDecisionNote: reqRow[0]?.decisionNote ?? "",
          refundRequestedAt: reqRow[0]?.createdAt ? reqRow[0].createdAt.toISOString() : "",
          counterpartySuspended: c.clientId === args.userId
            ? pro[0]?.status === "suspended"
            : client[0]?.status === "suspended",
          createdAt: c.createdAt.toISOString(),
          updatedAt: c.updatedAt.toISOString(),
        });
      }
      return { contracts: out };
    },
  }),

  signNda: defineAction({
    description: "Signs the contract's confidentiality agreement (NDA) as the caller themself. The server derives the signer's role (client / professional) from the contract — the client never sends a role, so one party cannot sign for the other — and rejects a second signature from the same party. The legal name, the server time and the agreement version are recorded.",
    request: z.object({
      userId: z.number().int().positive(),
      contractId: z.number().int().positive(),
      legalName: z.string().trim().min(3).max(120),
      accepted: z.boolean(),
    }),
    response: z.object({ ok: z.boolean(), role: z.string(), status: z.string(), signedAt: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      if (!args.accepted) throw new Error("Para firmar debes aceptar el acuerdo de confidencialidad.");
      const rows = await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1);
      const c = rows[0];
      if (!c) throw new Error("Contratación no encontrada.");
      // El rol lo decide el SERVIDOR a partir del contrato: lo que el
      // cliente envíe no puede convertirlo en la otra parte.
      const role = c.clientId === args.userId ? "client" : c.professionalId === args.userId ? "professional" : null;
      if (!role) throw new Error("Solo el cliente y el profesional de esta contratación pueden firmar su acuerdo de confidencialidad.");
      if (!c.ndaRequired) throw new Error("Esta contratación es anterior al acuerdo de confidencialidad de KYVA y no tiene NDA que firmar.");
      const existing = await db
        .select()
        .from(schema.ndaSignatures)
        .where(and(eq(schema.ndaSignatures.contractId, c.id), eq(schema.ndaSignatures.userId, args.userId)))
        .limit(1);
      if (existing.length > 0) throw new Error("Ya firmaste este acuerdo de confidencialidad.");
      const now = new Date();
      await db.insert(schema.ndaSignatures).values({
        contractId: c.id,
        userId: args.userId,
        role,
        legalName: args.legalName,
        agreementVersion: NDA_VERSION,
        signedAt: now,
      });
      const all = await db.select().from(schema.ndaSignatures).where(eq(schema.ndaSignatures.contractId, c.id));
      const status = ndaStatusOf(true, all);
      const otherId = role === "client" ? c.professionalId : c.clientId;
      const signerName = args.legalName;
      await notifyUser(ctx, db, otherId, "contract", status === "signed"
          ? `${signerName} firmó el acuerdo de confidencialidad (NDA) de “${c.title}”: ya lo firmaron ambas partes. Puedes consultarlo y descargarlo en el detalle de la contratación.`
          : `${signerName} firmó el acuerdo de confidencialidad (NDA) de “${c.title}”: falta tu firma en el detalle de la contratación.`, "", { kind: "contract", subject: "Novedades en tu contratación de KYVA", bodyText: status === "signed"
          ? `${signerName} firmó el acuerdo de confidencialidad (NDA) de “${c.title}”: ya lo firmaron ambas partes. Puedes consultarlo y descargarlo en el detalle de la contratación.`
          : `${signerName} firmó el acuerdo de confidencialidad (NDA) de “${c.title}”: falta tu firma en el detalle de la contratación.` });
      // When the second signature completes the NDA, the signer gets
      // their own confirmation too — in-app + email (best-effort).
      if (status === "signed") {
        await bestEffort("signNda signer confirmation", () =>
          notifyUser(ctx, db, args.userId, "contract", `El acuerdo de confidencialidad (NDA) de “${c.title}” ya está firmado por ambas partes. Puedes consultarlo y descargarlo en el detalle de la contratación.`, `contract:${c.id}`, {
            kind: "contract",
            subject: "Tu NDA en KYVA ya está firmado por ambas partes",
            bodyText: `El acuerdo de confidencialidad (NDA) de “${c.title}” ya está firmado por ambas partes.\n\nPuedes consultarlo y descargarlo en el detalle de la contratación, en KYVA → Mis contrataciones.`,
            subjectEn: "Your KYVA NDA is now signed by both parties",
            bodyTextEn: `The confidentiality agreement (NDA) for "${c.title}" is now signed by both parties.\n\nYou can read it and download it in the contract details, in KYVA → My contracts.`,
            sourceId: c.id,
          }),
        );
      }
      ctx.invalidateQueries();
      return { ok: true, role, status, signedAt: now.toISOString() };
    },
  }),

  getNda: defineAction({
    description: "Reads one contract's confidentiality agreement (NDA) for its two parties: the bilingual agreement text, the signature state (not_applicable / pending / partial / signed), every recorded signature with its legal name and server timestamp, and the signed document HTML the client downloads byte for byte as generated here.",
    request: z.object({ userId: z.number().int().positive(), contractId: z.number().int().positive() }),
    response: z.object({
      contractId: z.number(),
      title: z.string(),
      amount: z.number(),
      clientName: z.string(),
      professionalName: z.string(),
      ndaRequired: z.boolean(),
      status: z.string(),
      version: z.string(),
      agreementEs: z.array(z.string()),
      agreementEn: z.array(z.string()),
      signatures: z.array(z.object({ role: z.string(), legalName: z.string(), signedAt: z.string(), version: z.string() })),
      documentHtml: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1);
      const c = rows[0];
      if (!c || (c.clientId !== args.userId && c.professionalId !== args.userId)) throw new Error("Contratación no encontrada.");
      const client = await db.select().from(schema.users).where(eq(schema.users.id, c.clientId)).limit(1);
      const pro = await db.select().from(schema.users).where(eq(schema.users.id, c.professionalId)).limit(1);
      const sigs = await db
        .select()
        .from(schema.ndaSignatures)
        .where(eq(schema.ndaSignatures.contractId, c.id))
        .orderBy(schema.ndaSignatures.signedAt);
      return {
        contractId: c.id,
        title: c.title,
        amount: c.amount,
        clientName: client[0]?.name ?? "",
        professionalName: pro[0]?.name ?? "",
        ndaRequired: c.ndaRequired,
        status: ndaStatusOf(c.ndaRequired, sigs),
        version: NDA_VERSION,
        agreementEs: NDA_AGREEMENT_ES,
        agreementEn: NDA_AGREEMENT_EN,
        signatures: sigs.map((s) => ({ role: s.role, legalName: s.legalName, signedAt: s.signedAt.toISOString(), version: s.agreementVersion })),
        documentHtml: buildNdaDocumentHtml({ contract: c, clientName: client[0]?.name ?? "", professionalName: pro[0]?.name ?? "", signatures: sigs }),
      };
    },
  }),

  payContract: defineAction({
    description: "KYVA PAY test-mode checkout: records the service payment, confirms the contract and — in the same flow — creates the professional's settlement (payouts ledger) for exactly the 95% net with its own folio, then notifies both parties. Double track: a professional with a verified track record (or a repeat client) settles immediately as guaranteed; a new relationship settles as KYVA ESCROW held, released on delivery approval or automatically 48 h after delivery. An invited user on their first hire gets the KYVA-funded referral discount. No real money moves in the test environment; in live mode the same settlement is the Stripe Connect destination transfer.",
    request: z.object({
      contractId: z.number().int().positive(),
      userId: z.number().int().positive(),
      method: z.enum(["card", "spei"]),
      // SPEI only (antifraud): the payer's name as it appears on the
      // sending bank account, the transfer's tracking key and the
      // receipt image. A SPEI payment is never settled on the payer's
      // word: it lands in the admin verification queue and only
      // settles when KYVA confirms the money really arrived.
      payerName: z.string().trim().max(120).default(""),
      transferKey: z.string().trim().max(60).default(""),
      proofImage: z
        .object({ dataBase64: z.string().min(100).max(8_000_000), mimeType: z.string().max(40) })
        .optional(),
    }),
    response: z.object({ paymentId: z.number(), reference: z.string(), commission: z.number(), proNet: z.number(), payoutId: z.number(), payoutReference: z.string(), mode: z.string(), discountApplied: z.number(), pendingVerification: z.boolean(), verificationId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "pay_contract", 10, 60);
      const rows = await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1);
      const c = rows[0];
      if (!c || c.clientId !== args.userId) throw new Error("Contratación no encontrada.");
      if (c.billingType === "hourly") throw new Error("Este contrato es POR HORA: se paga semana a semana, solo por el registro semanal que apruebes (acción Pagar registro semanal).");
      if (c.status !== "pending_payment") throw new Error("Esta contratación ya no está pendiente de pago.");
      await assertCounterpartyActive(db, c.professionalId);
      const existing = await db
        .select()
        .from(schema.payments)
        .where(and(eq(schema.payments.contractId, c.id), eq(schema.payments.status, "confirmed_test")));
      if (existing.length > 0) throw new Error("Este pago ya fue registrado (protección contra pagos duplicados).");
      if (await hasPendingVerification(db, args.userId, "contract", c.id, null)) {
        throw new Error("Ya tienes un pago SPEI en verificación para esta contratación. Espera la revisión de KYVA antes de intentar otro pago: si el comprobante no coincide, se rechazará y podrás enviarlo de nuevo.");
      }
      if (args.method === "spei") {
        // Antifraud gate: verified legal identity + receipt proof, and
        // the settlement waits for KYVA's manual verification.
        await requireVerifiedIdentity(db, args.userId);
        if (args.payerName.trim().length < 5) throw new Error("Escribe el nombre completo tal como aparece en la cuenta bancaria desde la que transferiste.");
        if (!args.proofImage) throw new Error("Sube el comprobante de tu transferencia SPEI (captura o foto del recibo de tu banco): sin comprobante el pago no puede verificarse.");
        const bytes = decodeImageUpload(args.proofImage.dataBase64, args.proofImage.mimeType);
        const proofBlobKey = unguessableBlobKey("payment-proofs", args.userId, "proof");
        await ctx.blobs.put(proofBlobKey, bytes, { contentType: args.proofImage.mimeType });
        const reference = ref("KYVA-PAY");
        const [v] = await db
          .insert(schema.paymentVerifications)
          .values({
            userId: args.userId,
            channel: "spei",
            kind: "contract",
            contractId: c.id,
            amountMxn: c.amount,
            reference,
            payerName: args.payerName.trim(),
            transferKey: args.transferKey.trim(),
            proofBlobKey,
            status: "pendiente",
          })
          .returning({ id: schema.paymentVerifications.id });
        await notifyUser(ctx, db, args.userId, "payment", `Recibimos tu comprobante SPEI de ${moneyFmt(c.amount)} por “${c.title}” (referencia ${reference}). Tu pago está EN VERIFICACIÓN: KYVA confirmará que el dinero llegó antes de liquidarlo al profesional. Te avisaremos en cuanto se apruebe.`, `contract:${args.contractId}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Recibimos tu comprobante SPEI de ${moneyFmt(c.amount)} por “${c.title}” (referencia ${reference}). Tu pago está EN VERIFICACIÓN: KYVA confirmará que el dinero llegó antes de liquidarlo al profesional. Te avisaremos en cuanto se apruebe.` });
        const admins = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin"));
        for (const a of admins) {
          await notify(db, a.id, "payment", `Pago SPEI por verificar: ${moneyFmt(c.amount)} de la contratación “${c.title}” (referencia ${reference}). Revisa el comprobante y la identidad del pagador en KYVA ADMIN → Verificación de pagos.`, "admin");
        }
        ctx.invalidateQueries();
        return { paymentId: 0, reference, commission: 0, proNet: 0, payoutId: 0, payoutReference: "", mode: "verification", discountApplied: 0, pendingVerification: true, verificationId: v!.id };
      }
      const settled = await settleContractPayment(db, c, args.userId, args.method, ctx);
      ctx.invalidateQueries();
      return { ...settled, pendingVerification: false, verificationId: 0 };
    },
  }),

  releaseEscrow: defineAction({
    description: "KYVA ESCROW: the client releases the held settlement of a paid contract to the professional (delivery approval). Also fires automatically 48 h after delivery without a client response; this action is the manual, immediate path.",
    request: z.object({
      contractId: z.number().int().positive(),
      userId: z.number().int().positive(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      const rows = await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1);
      const c = rows[0];
      if (!c || c.clientId !== args.userId) throw new Error("Contratación no encontrada.");
      if (c.escrowStatus !== "held") throw new Error("Esta contratación no tiene un pago retenido por liberar.");
      if (c.status === "disputed" || c.status === "refund_requested") throw new Error("El pago está en revisión (disputa o reembolso): KYVA debe resolver el caso antes de liberar.");
      await releaseEscrow(db, c, false, ctx);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  updateContractStatus: defineAction({
    description: "Moves a contract through its lifecycle: start work, mark delivered, complete, cancel, request refund or open a dispute.",
    request: z.object({
      contractId: z.number().int().positive(),
      userId: z.number().int().positive(),
      action: z.enum(["start", "deliver", "complete", "cancel", "refund", "dispute"]),
      reason: z.string().max(2000).optional(),
      evidence: z.string().max(5000).optional(),
    }),
    response: okResponse,
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1);
      const c = rows[0];
      if (!c || (c.clientId !== args.userId && c.professionalId !== args.userId)) throw new Error("Contratación no encontrada.");
      await assertAccountActive(db, args.userId);
      // One pending refund request per contract: a second request while
      // Dilan is still deciding would double-email and double-count.
      if (args.action === "refund") {
        const pending = await db
          .select({ id: schema.refundRequests.id })
          .from(schema.refundRequests)
          .where(and(eq(schema.refundRequests.contractId, c.id), eq(schema.refundRequests.status, "pending")))
          .limit(1);
        if (pending.length > 0) throw new Error("Ya hay una solicitud de reembolso pendiente en esta contratación. El súper admin de KYVA la está revisando; te avisaremos en cuanto se decida.");
      }
      const isClient = c.clientId === args.userId;
      const transitions: Record<string, { from: string[]; to: typeof c.status; byClient: boolean | null; note: string }> = {
        start: { from: ["paid"], to: "in_progress", byClient: false, note: "El profesional inició el servicio." },
        deliver: { from: ["in_progress", "paid"], to: "delivered", byClient: false, note: "El profesional marcó el servicio como entregado." },
        complete: { from: ["delivered"], to: "completed", byClient: true, note: "El cliente confirmó la recepción: contratación completada." },
        cancel: { from: ["pending_payment"], to: "cancelled", byClient: null, note: "La contratación fue cancelada." },
        refund: { from: ["paid", "in_progress", "delivered"], to: "refund_requested", byClient: true, note: "El cliente solicitó un reembolso." },
        dispute: { from: ["paid", "in_progress", "delivered", "completed"], to: "disputed", byClient: null, note: "Se abrió una disputa. El equipo KYVA revisará el caso." },
      };
      const t = transitions[args.action]!;
      // Cancelling only makes sense BEFORE money moves. A PAID fixed
      // contract is never cancelled into the void (the payment and the
      // professional's settlement would be orphaned): the client's
      // money-back door is the refund request, which KYVA ADMIN
      // resolves with the full reversal. An hourly contract in
      // progress CAN be cancelled by either party: no upfront payment
      // exists, weeks already paid stay paid (they pay work already
      // done) and no new week can be charged afterwards.
      if (args.action === "cancel" && c.status === "paid" && c.billingType !== "hourly") {
        throw new Error("Esta contratación ya está pagada y no se puede cancelar directamente: el dinero ya se movió. Si eres el cliente y quieres recuperarlo, usa «Solicitar reembolso» y KYVA ADMIN resolverá la devolución completa; si hay un problema con el servicio, abre una disputa (KYVA RESOLVE).");
      }
      const cancelAllowed = args.action === "cancel" && c.billingType === "hourly" && (c.status === "in_progress" || c.status === "paid");
      if (!t.from.includes(c.status) && !cancelAllowed) throw new Error(`No se puede realizar esta acción con el estado actual (${c.status}).`);
      // A dispute opened from here must still become a real KYVA
      // RESOLVE case (checked below, before the status flips): a
      // contract flagged `disputed` with no case row would be a dead
      // end — KYVA ADMIN resolves CASES, and the resolution is what
      // restores the contract's previous status.
      if (args.action === "dispute") {
        const openCases = await db
          .select()
          .from(schema.disputes)
          .where(eq(schema.disputes.contractId, c.id));
        if (openCases.some((d) => d.status === "open" || d.status === "in_review")) {
          throw new Error("Ya hay un caso KYVA RESOLVE abierto en esta contratación. KYVA lo está revisando; no hace falta abrir otro.");
        }
      }
      // Un contrato por hora solo se cierra limpio: sin temporizador
      // corriendo y sin un registro semanal esperando revisión.
      if (args.action === "complete" && c.billingType === "hourly") {
        const entries = await db.select().from(schema.timeEntries).where(eq(schema.timeEntries.contractId, c.id));
        if (entries.some((e) => e.endedAt === null)) throw new Error("El profesional tiene el temporizador corriendo: debe detenerlo antes de cerrar el contrato.");
        const logs = await db.select().from(schema.weeklyLogs).where(eq(schema.weeklyLogs.contractId, c.id));
        if (logs.some((l) => l.status === "submitted")) throw new Error("Hay un registro semanal esperando tu revisión: apruébalo o pide cambios antes de cerrar el contrato.");
        if (logs.some((l) => l.status === "approved")) throw new Error("Hay un registro semanal aprobado sin pagar: págala antes de cerrar el contrato.");
      }
      if (t.byClient === true && !isClient) throw new Error("Solo el cliente puede realizar esta acción.");
      if (t.byClient === false && isClient) throw new Error("Solo el profesional puede realizar esta acción.");
      // A refund request remembers the exact status it came from, so
      // KYVA ADMIN can restore it verbatim if the refund is rejected.
      // Delivery stamps deliveredAt: KYVA ESCROW's 48-hour auto-release
      // clock runs from that exact moment.
      await db
        .update(schema.contracts)
        .set({
          status: t.to,
          updatedAt: new Date(),
          ...(args.action === "refund" ? { refundFromStatus: c.status } : {}),
          ...(args.action === "deliver" ? { deliveredAt: new Date() } : {}),
        })
        .where(eq(schema.contracts.id, c.id));
      if (args.action === "dispute") {
        // The flag alone is a dead end: open the real RESOLVE case in
        // the same step, remembering the status it interrupted so the
        // admin resolution can restore it verbatim.
        await db.insert(schema.disputes).values({
          contractId: c.id,
          reporterId: args.userId,
          reason: "Disputa abierta desde Mis contrataciones, sin detalle escrito. / Dispute opened from My contracts, with no written detail.",
          evidence: "",
          contractStatusBefore: c.status,
          status: "open",
        });
        const admins = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin"));
        for (const a of admins) {
          await bestEffort("updateContractStatus dispute notify", () =>
            notify(db, a.id, "dispute", `Nuevo caso KYVA RESOLVE en “${c.title}” abierto desde Mis contrataciones. Revísalo en KYVA ADMIN → KYVA RESOLVE.`, "admin"));
        }
      }
      const otherId = isClient ? c.professionalId : c.clientId;
      if (args.action === "refund") {
        // The refund request opens the ledger row, emails Dilan with
        // the full case and notifies both parties it is pending. The
        // money does NOT move here — only the super admin moves it.
        await openRefundRequest(ctx, db, c, args.userId, args.reason ?? "", args.evidence ?? "");
      } else {
        await bestEffort("updateContractStatus notify", () => notifyUser(ctx, db, otherId, "contract", `${t.note} (“${c.title}”)`, `contract:${c.id}`, { kind: "contract", subject: "Novedades en tu contratación de KYVA", bodyText: `${t.note} (“${c.title}”)` }));
      }
      if (args.action === "cancel") {
        // Hourly cancel auto-stops any running timer: no orphan time
        // can accrue (or be billed) after the contract is closed.
        await stopRunningTimers(db, c.id);
      }
      if (args.action === "complete") {
        // Confirming receipt IS the delivery approval: a held escrow
        // settlement is released to the professional in the same step —
        // UNLESS the professional is suspended, in which case the
        // contract still completes but the money stays held and the
        // client is told the release waits for reactivation.
        // ORDER (QA B-2): the escrow release runs BEFORE the
        // recommendations — a failure in the recommendation step must
        // never leave a "completed" contract with its escrow retained.
        if (c.escrowStatus === "held") {
          const fresh = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, c.id)).limit(1))[0];
          if (fresh) {
            const released = await releaseEscrow(db, fresh, false, ctx);
            if (!released && (await isSuspended(db, c.professionalId))) {
              await bestEffort("updateContractStatus suspended-escrow notify", () =>
                notifyUser(ctx, db, c.clientId, "payment", `Confirmaste la recepción de “${c.title}”: la contratación quedó completada, pero la liquidación retenida en KYVA ESCROW seguirá en espera porque la cuenta del profesional está suspendida. Se liberará en cuanto su cuenta se reactive; si su apelación no procede, KYVA te devolverá el dinero.`, `contract:${c.id}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Confirmaste la recepción de “${c.title}”: la contratación quedó completada, pero la liquidación retenida en KYVA ESCROW seguirá en espera porque la cuenta del profesional está suspendida. Se liberará en cuanto su cuenta se reactive; si su apelación no procede, KYVA te devolverá el dinero.` }));
            }
          }
        }
        // Smart recommendations: the client just finished a contract —
        // surface OTHER professionals in the same category, and notify
        // them once per professional ("Te puede interesar esto").
        // Best-effort (QA B-2): recommendations are a bonus, never a
        // reason to fail a completion whose status and escrow are
        // already settled — and the per-contract cap (QA G-1) makes a
        // partial batch safe to leave as is.
        await bestEffort("updateContractStatus recommendations", () => maybeCreateRecommendations(db, c, { ctx }));
        // The client's first completed hire pays the referral reward
        // to both sides when the client arrived invited.
        await maybeRewardReferral(db, c.clientId, ctx);
      }
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  // ---------- contratos por hora: creación, temporizador y registro semanal ----------

  createHourlyContract: defineAction({
    description: "Creates an hourly contract directly between a client and a professional: agreed hourly rate, born active (no upfront payment), worked with the timer and billed through the client-approved weekly log with the same 95/5 split.",
    request: z.object({
      clientId: z.number().int().positive(),
      professionalId: z.number().int().positive(),
      title: z.string().trim().min(5).max(140),
      scope: z.string().trim().max(1200).default(""),
      hourlyRateMxn: z.number().int().min(1).max(1000000),
    }),
    response: z.object({ contractId: z.number(), conversationId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (args.clientId === args.professionalId) throw new Error("No puedes contratarte a ti mismo por hora.");
      await assertAccountActive(db, args.clientId);
      await enforceRateLimit(db, `user:${args.clientId}`, "create_hourly_contract", 20, 60);
      const pro = await db.select().from(schema.users).where(eq(schema.users.id, args.professionalId)).limit(1);
      if (!pro[0] || pro[0].status !== "active") throw new Error("Profesional no encontrado.");
      const scope = [args.scope, `Contrato por hora: tarifa pactada de ${moneyFmt(args.hourlyRateMxn)} por hora trabajada. El tiempo se registra con el temporizador de KYVA (o captura manual) y se cobra por registro semanal aprobado por el cliente.`].filter(Boolean).join("\n");
      const [contract] = await db
        .insert(schema.contracts)
        .values({
          clientId: args.clientId,
          professionalId: args.professionalId,
          title: args.title,
          scope,
          amount: 0,
          billingType: "hourly",
          hourlyRateMxn: args.hourlyRateMxn,
          status: "in_progress",
          // NDA con firma de ambas partes (migración 0042): todo
          // contrato nuevo lo exige, sin excepción por tipo.
          ndaRequired: true,
        })
        .returning({ id: schema.contracts.id });
      const [conv] = await db
        .insert(schema.conversations)
        .values({ clientId: args.clientId, professionalId: args.professionalId, contractId: contract!.id })
        .returning({ id: schema.conversations.id });
      await notifyUser(ctx, db, args.professionalId, "contract", `Nueva contratación POR HORA: “${args.title}” a ${moneyFmt(args.hourlyRateMxn)} por hora. Ya puedes registrar tu tiempo con el temporizador en Mis contrataciones.`, `contract:${contract!.id}`, { kind: "contract", subject: "Novedades en tu contratación de KYVA", bodyText: `Nueva contratación POR HORA: “${args.title}” a ${moneyFmt(args.hourlyRateMxn)} por hora. Ya puedes registrar tu tiempo con el temporizador en Mis contrataciones.` });
      ctx.invalidateQueries();
      return { contractId: contract!.id, conversationId: conv!.id };
    },
  }),

  getTimeTracking: defineAction({
    description: "Time tracking of one hourly contract for its two parties: timer state, every time entry, the weekly logs and the tracked / submitted / approved / paid totals.",
    request: z.object({
      userId: z.number().int().positive(),
      contractId: z.number().int().positive(),
    }),
    response: z.object({
      billingType: z.string(),
      hourlyRateMxn: z.number(),
      runningEntryId: z.number(),
      entries: z.array(z.object({
        id: z.number(), contractId: z.number(), startedAt: z.string(), endedAt: z.string(),
        durationSec: z.number(), note: z.string(), source: z.string(), weeklyLogId: z.number(),
        weekStart: z.string(), running: z.boolean(),
      })),
      weeklyLogs: z.array(z.object({
        id: z.number(), contractId: z.number(), weekStart: z.string(), weekEnd: z.string(),
        totalSeconds: z.number(), totalAmountMxn: z.number(), hourlyRateMxn: z.number(),
        status: z.string(), clientNote: z.string(), paymentId: z.number(),
        submittedAt: z.string(), reviewedAt: z.string(), paidAt: z.string(),
      })),
      totals: z.object({
        trackedSeconds: z.number(),
        unbilledSeconds: z.number(),
        submittedSeconds: z.number(),
        approvedSeconds: z.number(),
        paidSeconds: z.number(),
        paidAmountMxn: z.number(),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1))[0];
      if (!c || (c.clientId !== args.userId && c.professionalId !== args.userId)) throw new Error("Contratación no encontrada.");
      const entries = await db.select().from(schema.timeEntries).where(eq(schema.timeEntries.contractId, c.id)).orderBy(desc(schema.timeEntries.id));
      const logs = await db.select().from(schema.weeklyLogs).where(eq(schema.weeklyLogs.contractId, c.id)).orderBy(desc(schema.weeklyLogs.id));
      const logById = new Map(logs.map((l) => [l.id, l]));
      const stopped = entries.filter((e) => e.endedAt !== null);
      const trackedSeconds = stopped.reduce((a, e) => a + e.durationSec, 0);
      const secondsWhere = (pred: (e: TimeEntryRow) => boolean) => stopped.filter(pred).reduce((a, e) => a + e.durationSec, 0);
      const unbilledSeconds = secondsWhere((e) => e.weeklyLogId === null);
      const byStatus = (st: string) => secondsWhere((e) => e.weeklyLogId !== null && logById.get(e.weeklyLogId)?.status === st);
      return {
        billingType: c.billingType,
        hourlyRateMxn: c.hourlyRateMxn,
        runningEntryId: entries.find((e) => e.endedAt === null)?.id ?? 0,
        entries: entries.map(toTimeEntry),
        weeklyLogs: logs.map(toWeeklyLog),
        totals: {
          trackedSeconds,
          unbilledSeconds,
          submittedSeconds: byStatus("submitted"),
          approvedSeconds: byStatus("approved"),
          paidSeconds: byStatus("paid"),
          paidAmountMxn: logs.filter((l) => l.status === "paid").reduce((a, l) => a + l.totalAmountMxn, 0),
        },
      };
    },
  }),

  startTimer: defineAction({
    description: "Starts the work timer of an hourly contract (professional only). Only one timer can run per contract; the session is timed server-side from this moment.",
    request: z.object({
      userId: z.number().int().positive(),
      contractId: z.number().int().positive(),
      note: z.string().trim().max(300).default(""),
    }),
    response: z.object({ entryId: z.number(), startedAt: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1))[0];
      if (!c || c.professionalId !== args.userId) throw new Error("Solo el profesional de este contrato puede iniciar el temporizador.");
      if (c.billingType !== "hourly") throw new Error("Este contrato no es por hora.");
      if (!["in_progress", "paid", "delivered"].includes(c.status)) throw new Error("El contrato no está activo para registrar tiempo.");
      await assertAccountActive(db, args.userId);
      const entries = await db.select().from(schema.timeEntries).where(eq(schema.timeEntries.contractId, c.id));
      if (entries.some((e) => e.endedAt === null)) throw new Error("Ya hay un temporizador corriendo en este contrato: deténlo antes de iniciar otro.");
      const now = new Date();
      const [e] = await db
        .insert(schema.timeEntries)
        .values({ contractId: c.id, professionalId: args.userId, startedAt: now, endedAt: null, durationSec: 0, note: args.note, source: "timer" })
        .returning({ id: schema.timeEntries.id });
      await notifyUser(ctx, db, c.clientId, "contract", `El profesional inició el temporizador en “${c.title}”: el tiempo ya se está registrando en vivo.`, `contract:${c.id}`, { kind: "contract", subject: "Novedades en tu contratación de KYVA", bodyText: `El profesional inició el temporizador en “${c.title}”: el tiempo ya se está registrando en vivo.` });
      ctx.invalidateQueries();
      return { entryId: e!.id, startedAt: now.toISOString() };
    },
  }),

  stopTimer: defineAction({
    description: "Stops a running timer session (professional only) and freezes its real duration in seconds, computed server-side from the start timestamp.",
    request: z.object({
      userId: z.number().int().positive(),
      entryId: z.number().int().positive(),
      note: z.string().trim().max(300).default(""),
    }),
    response: z.object({ durationSec: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const e = (await db.select().from(schema.timeEntries).where(eq(schema.timeEntries.id, args.entryId)).limit(1))[0];
      if (!e || e.professionalId !== args.userId) throw new Error("Sesión de tiempo no encontrada.");
      if (e.endedAt !== null) throw new Error("Esta sesión ya fue detenida.");
      await assertAccountActive(db, args.userId);
      const now = new Date();
      const durationSec = Math.max(0, Math.floor((now.getTime() - e.startedAt.getTime()) / 1000));
      await db
        .update(schema.timeEntries)
        .set({ endedAt: now, durationSec, note: args.note || e.note, updatedAt: now })
        .where(eq(schema.timeEntries.id, e.id));
      const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, e.contractId)).limit(1))[0];
      if (c) await notifyUser(ctx, db, c.clientId, "contract", `El profesional detuvo el temporizador en “${c.title}”: sesión de ${Math.floor(durationSec / 3600)} h ${Math.floor((durationSec % 3600) / 60)} min registrada.`, `contract:${c.id}`, { kind: "contract", subject: "Novedades en tu contratación de KYVA", bodyText: `El profesional detuvo el temporizador en “${c.title}”: sesión de ${Math.floor(durationSec / 3600)} h ${Math.floor((durationSec % 3600) / 60)} min registrada.` });
      ctx.invalidateQueries();
      return { durationSec };
    },
  }),

  addManualTimeEntry: defineAction({
    description: "Adds a manual time entry to an hourly contract (professional only): a date plus a duration in minutes, for work done without the timer. Rejected when that week already has a submitted, approved or paid weekly log.",
    request: z.object({
      userId: z.number().int().positive(),
      contractId: z.number().int().positive(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida (AAAA-MM-DD)."),
      minutes: z.number().int().min(1).max(1440),
      note: z.string().trim().max(300).default(""),
    }),
    response: z.object({ entryId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1))[0];
      if (!c || c.professionalId !== args.userId) throw new Error("Solo el profesional de este contrato puede registrar tiempo.");
      if (c.billingType !== "hourly") throw new Error("Este contrato no es por hora.");
      if (!["in_progress", "paid", "delivered"].includes(c.status)) throw new Error("El contrato no está activo para registrar tiempo.");
      await assertAccountActive(db, args.userId);
      const startedAt = new Date(`${args.date}T09:00:00Z`);
      if (Number.isNaN(startedAt.getTime())) throw new Error("Fecha inválida.");
      const ws = weekStartOf(startedAt);
      const logs = await db.select().from(schema.weeklyLogs).where(eq(schema.weeklyLogs.contractId, c.id));
      if (logs.some((l) => l.weekStart === ws && ["submitted", "approved", "paid"].includes(l.status))) {
        throw new Error("Esa semana ya tiene un registro enviado, aprobado o pagado: no se le pueden agregar horas.");
      }
      const endedAt = new Date(startedAt.getTime() + args.minutes * 60_000);
      const [e] = await db
        .insert(schema.timeEntries)
        .values({ contractId: c.id, professionalId: args.userId, startedAt, endedAt, durationSec: args.minutes * 60, note: args.note, source: "manual" })
        .returning({ id: schema.timeEntries.id });
      ctx.invalidateQueries();
      return { entryId: e!.id };
    },
  }),

  deleteTimeEntry: defineAction({
    description: "Deletes one of the professional's own time entries while it is not locked inside a submitted, approved or paid weekly log.",
    request: z.object({
      userId: z.number().int().positive(),
      entryId: z.number().int().positive(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const e = (await db.select().from(schema.timeEntries).where(eq(schema.timeEntries.id, args.entryId)).limit(1))[0];
      if (!e || e.professionalId !== args.userId) throw new Error("Sesión de tiempo no encontrada.");
      await assertAccountActive(db, args.userId);
      if (e.weeklyLogId !== null) {
        const log = (await db.select().from(schema.weeklyLogs).where(eq(schema.weeklyLogs.id, e.weeklyLogId)).limit(1))[0];
        if (log && ["submitted", "approved", "paid"].includes(log.status)) {
          throw new Error("Esta sesión está dentro de un registro semanal enviado: no se puede borrar.");
        }
      }
      await db.delete(schema.timeEntries).where(eq(schema.timeEntries.id, e.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  submitWeeklyLog: defineAction({
    description: "Submits one week of tracked time to the client for approval (professional only): freezes the week's total hours and amount at the contract's hourly rate and locks its entries.",
    request: z.object({
      userId: z.number().int().positive(),
      contractId: z.number().int().positive(),
      weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Semana inválida (AAAA-MM-DD)."),
    }),
    response: z.object({ weeklyLogId: z.number(), totalSeconds: z.number(), totalAmountMxn: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1))[0];
      if (!c || c.professionalId !== args.userId) throw new Error("Solo el profesional de este contrato puede enviar el registro semanal.");
      if (c.billingType !== "hourly") throw new Error("Este contrato no es por hora.");
      if (["cancelled", "completed", "refunded"].includes(c.status)) throw new Error("Este contrato por hora ya está cerrado: no se pueden enviar más registros semanales.");
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "submit_weekly_log", 30, 60);
      const logs = await db.select().from(schema.weeklyLogs).where(eq(schema.weeklyLogs.contractId, c.id));
      if (logs.some((l) => l.weekStart === args.weekStart && ["submitted", "approved", "paid"].includes(l.status))) {
        throw new Error("Esa semana ya tiene un registro enviado, aprobado o pagado.");
      }
      const entries = await db.select().from(schema.timeEntries).where(eq(schema.timeEntries.contractId, c.id));
      const weekEntries = entries.filter((e) => e.endedAt !== null && e.weeklyLogId === null && weekStartOf(e.startedAt) === args.weekStart);
      if (weekEntries.length === 0) throw new Error("No hay horas registradas y sin enviar en esa semana.");
      const totalSeconds = weekEntries.reduce((a, e) => a + e.durationSec, 0);
      if (totalSeconds <= 0) throw new Error("El total de esa semana es cero: registra tiempo antes de enviarla.");
      const totalAmountMxn = hourlyAmountMxn(c.hourlyRateMxn, totalSeconds);
      const [log] = await db
        .insert(schema.weeklyLogs)
        .values({
          contractId: c.id,
          professionalId: c.professionalId,
          clientId: c.clientId,
          weekStart: args.weekStart,
          weekEnd: weekEndOf(args.weekStart),
          totalSeconds,
          totalAmountMxn,
          hourlyRateMxn: c.hourlyRateMxn,
          status: "submitted",
        })
        .returning({ id: schema.weeklyLogs.id });
      for (const e of weekEntries) {
        await db.update(schema.timeEntries).set({ weeklyLogId: log!.id, updatedAt: new Date() }).where(eq(schema.timeEntries.id, e.id));
      }
      const hours = (totalSeconds / 3600).toFixed(2);
      await notifyUser(ctx, db, c.clientId, "contract", `Registro semanal para tu aprobación: “${c.title}”, semana del ${args.weekStart} al ${weekEndOf(args.weekStart)} — ${hours} h por ${moneyFmt(totalAmountMxn)}. Revísalo en Mis contrataciones.`, `contract:${c.id}`, { kind: "contract", subject: "Novedades en tu contratación de KYVA", bodyText: `Registro semanal para tu aprobación: “${c.title}”, semana del ${args.weekStart} al ${weekEndOf(args.weekStart)} — ${hours} h por ${moneyFmt(totalAmountMxn)}. Revísalo en Mis contrataciones.` });
      ctx.invalidateQueries();
      return { weeklyLogId: log!.id, totalSeconds, totalAmountMxn };
    },
  }),

  reviewWeeklyLog: defineAction({
    description: "Client reviews a submitted weekly log: approving freezes it as payable; requesting changes unlocks its entries so the professional can correct and resubmit.",
    request: z.object({
      userId: z.number().int().positive(),
      weeklyLogId: z.number().int().positive(),
      action: z.enum(["approve", "changes"]),
      note: z.string().trim().max(600).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const log = (await db.select().from(schema.weeklyLogs).where(eq(schema.weeklyLogs.id, args.weeklyLogId)).limit(1))[0];
      if (!log || log.clientId !== args.userId) throw new Error("Solo el cliente de este contrato puede revisar el registro semanal.");
      if (log.status !== "submitted") throw new Error("Este registro ya fue revisado.");
      await assertAccountActive(db, args.userId);
      const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, log.contractId)).limit(1))[0];
      if (c && ["cancelled", "completed", "refunded"].includes(c.status)) throw new Error("Este contrato por hora ya está cerrado: su registro semanal ya no se puede revisar.");
      const now = new Date();
      if (args.action === "approve") {
        await db.update(schema.weeklyLogs).set({ status: "approved", clientNote: args.note, reviewedAt: now, updatedAt: now }).where(eq(schema.weeklyLogs.id, log.id));
        if (c) await notifyUser(ctx, db, c.professionalId, "contract", `El cliente APROBÓ tu registro semanal de “${c.title}” (semana del ${log.weekStart}): ${moneyFmt(log.totalAmountMxn)}. Ya puede pagarlo con KYVA PAY.`, `contract:${c.id}`, { kind: "contract", subject: "Novedades en tu contratación de KYVA", bodyText: `El cliente APROBÓ tu registro semanal de “${c.title}” (semana del ${log.weekStart}): ${moneyFmt(log.totalAmountMxn)}. Ya puede pagarlo con KYVA PAY.` });
      } else {
        await db.update(schema.weeklyLogs).set({ status: "changes_requested", clientNote: args.note, reviewedAt: now, updatedAt: now }).where(eq(schema.weeklyLogs.id, log.id));
        const entries = await db.select().from(schema.timeEntries).where(eq(schema.timeEntries.weeklyLogId, log.id));
        for (const e of entries) {
          await db.update(schema.timeEntries).set({ weeklyLogId: null, updatedAt: now }).where(eq(schema.timeEntries.id, e.id));
        }
        if (c) await notifyUser(ctx, db, c.professionalId, "contract", `El cliente pidió CAMBIOS en tu registro semanal de “${c.title}” (semana del ${log.weekStart})${args.note ? `: “${args.note}”` : ""}. Tus horas quedaron liberadas para corregirlas y reenviar.`, `contract:${c.id}`, { kind: "contract", subject: "Novedades en tu contratación de KYVA", bodyText: `El cliente pidió CAMBIOS en tu registro semanal de “${c.title}” (semana del ${log.weekStart})${args.note ? `: “${args.note}”` : ""}. Tus horas quedaron liberadas para corregirlas y reenviar.` });
      }
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  payWeeklyLog: defineAction({
    description: "KYVA PAY test-mode payment of an APPROVED weekly log: records the payment with the same 95/5 split (5% KYVA commission, 95% professional net) and creates the professional's guaranteed settlement in the same flow — the client's approval of the log is the delivery approval, so no escrow hold applies. No real money moves in test mode.",
    request: z.object({
      userId: z.number().int().positive(),
      weeklyLogId: z.number().int().positive(),
      method: z.enum(["card", "spei"]),
      // SPEI only (antifraud): sender name, tracking key and receipt
      // image — the week is only marked paid once KYVA verifies the
      // transfer really arrived (same rule as contract SPEI payments).
      payerName: z.string().trim().max(120).default(""),
      transferKey: z.string().trim().max(60).default(""),
      proofImage: z
        .object({ dataBase64: z.string().min(100).max(8_000_000), mimeType: z.string().max(40) })
        .optional(),
    }),
    response: z.object({ paymentId: z.number(), reference: z.string(), commission: z.number(), proNet: z.number(), payoutReference: z.string(), pendingVerification: z.boolean(), verificationId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const log = (await db.select().from(schema.weeklyLogs).where(eq(schema.weeklyLogs.id, args.weeklyLogId)).limit(1))[0];
      if (!log || log.clientId !== args.userId) throw new Error("Solo el cliente de este contrato puede pagar el registro semanal.");
      if (log.status !== "approved") throw new Error("Este registro no está aprobado y listo para pagar.");
      await assertAccountActive(db, args.userId);
      const wc = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, log.contractId)).limit(1))[0];
      if (wc && ["cancelled", "completed", "refunded"].includes(wc.status)) throw new Error("Este contrato por hora ya está cerrado: su registro semanal ya no se puede pagar.");
      await assertCounterpartyActive(db, wc ? wc.professionalId : 0);
      await enforceRateLimit(db, `user:${args.userId}`, "pay_weekly_log", 10, 60);
      if (await hasPendingVerification(db, args.userId, "contract", null, null, log.id)) {
        throw new Error("Ya tienes un pago SPEI en verificación para este registro semanal. Espera la revisión de KYVA antes de intentar otro pago.");
      }
      if (args.method === "spei") {
        await requireVerifiedIdentity(db, args.userId);
        if (args.payerName.trim().length < 5) throw new Error("Escribe el nombre completo tal como aparece en la cuenta bancaria desde la que transferiste.");
        if (!args.proofImage) throw new Error("Sube el comprobante de tu transferencia SPEI: sin comprobante el pago no puede verificarse.");
        const bytes = decodeImageUpload(args.proofImage.dataBase64, args.proofImage.mimeType);
        const proofBlobKey = unguessableBlobKey("payment-proofs", args.userId, "proof");
        await ctx.blobs.put(proofBlobKey, bytes, { contentType: args.proofImage.mimeType });
        const reference = ref("KYVA-PAY");
        const [v] = await db
          .insert(schema.paymentVerifications)
          .values({
            userId: args.userId,
            channel: "spei",
            kind: "contract",
            contractId: log.contractId,
            weeklyLogId: log.id,
            amountMxn: log.totalAmountMxn,
            reference,
            payerName: args.payerName.trim(),
            transferKey: args.transferKey.trim(),
            proofBlobKey,
            status: "pendiente",
          })
          .returning({ id: schema.paymentVerifications.id });
        await notifyUser(ctx, db, args.userId, "payment", `Recibimos tu comprobante SPEI de ${moneyFmt(log.totalAmountMxn)} por el registro semanal del ${log.weekStart} (referencia ${reference}). Está EN VERIFICACIÓN: la semana se marcará pagada en cuanto KYVA confirme que el dinero llegó.`, `contract:${log.contractId}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Recibimos tu comprobante SPEI de ${moneyFmt(log.totalAmountMxn)} por el registro semanal del ${log.weekStart} (referencia ${reference}). Está EN VERIFICACIÓN: la semana se marcará pagada en cuanto KYVA confirme que el dinero llegó.` });
        const admins = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin"));
        for (const a of admins) {
          await notify(db, a.id, "payment", `Pago SPEI por verificar: ${moneyFmt(log.totalAmountMxn)} de un registro semanal por hora (referencia ${reference}). Revisa el comprobante en KYVA ADMIN → Verificación de pagos.`, "admin");
        }
        ctx.invalidateQueries();
        return { paymentId: 0, reference, commission: 0, proNet: 0, payoutReference: "", pendingVerification: true, verificationId: v!.id };
      }
      const settled = await settleWeeklyLogPayment(db, log, args.userId, args.method, ctx);
      ctx.invalidateQueries();
      return { ...settled, pendingVerification: false, verificationId: 0 };
    },
  }),

  // ---------- subscriptions ----------

  subscribe: defineAction({
    description: "Activates a KYVA membership through the KYVA PAY test checkout: KYVA CLIENT or KYVA PROFESSIONAL at $50 MXN/month, KYVA BUSINESS (company accounts only, both sides) at $99 MXN/month.",
    request: z.object({
      userId: z.number().int().positive(),
      plan: z.enum(["client", "professional", "company"]),
      method: z.enum(["card", "spei"]),
      // SPEI only (antifraud): sender name, tracking key and receipt
      // image — the membership only activates once KYVA verifies the
      // transfer really arrived.
      payerName: z.string().trim().max(120).default(""),
      transferKey: z.string().trim().max(60).default(""),
      proofImage: z
        .object({ dataBase64: z.string().min(100).max(8_000_000), mimeType: z.string().max(40) })
        .optional(),
    }),
    response: z.object({ subscription: subscriptionShape.nullable(), reference: z.string(), pendingVerification: z.boolean(), verificationId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      // KYVA BUSINESS is for company accounts only: it unlocks both
      // sides for $99, so a personal account must never buy it (it
      // would open both role gates for the price of one role plan).
      if (args.plan === "company") {
        const u = (await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1))[0];
        if (!u || u.accountType !== "company") throw new Error("KYVA BUSINESS es solo para cuentas de empresa.");
      }
      const price = priceForPlan(args.plan);
      const current = await activeSub(db, args.userId, args.plan);
      if (current) throw new Error("Ya tienes esta membresía activa.");
      if (args.method === "spei") {
        await requireVerifiedIdentity(db, args.userId);
        if (args.payerName.trim().length < 5) throw new Error("Escribe el nombre completo tal como aparece en la cuenta bancaria desde la que transferiste.");
        if (!args.proofImage) throw new Error("Sube el comprobante de tu transferencia SPEI: sin comprobante el pago no puede verificarse.");
        const pendingRows = await db
          .select()
          .from(schema.paymentVerifications)
          .where(and(eq(schema.paymentVerifications.userId, args.userId), eq(schema.paymentVerifications.status, "pendiente"), eq(schema.paymentVerifications.kind, "subscription"), eq(schema.paymentVerifications.plan, args.plan)));
        if (pendingRows.length > 0) throw new Error("Ya tienes un pago SPEI de esta membresía en verificación. Espera la revisión de KYVA.");
        const bytes = decodeImageUpload(args.proofImage.dataBase64, args.proofImage.mimeType);
        const proofBlobKey = unguessableBlobKey("payment-proofs", args.userId, "proof");
        await ctx.blobs.put(proofBlobKey, bytes, { contentType: args.proofImage.mimeType });
        const reference = ref("KYVA-SUB");
        const [v] = await db
          .insert(schema.paymentVerifications)
          .values({
            userId: args.userId,
            channel: "spei",
            kind: "subscription",
            plan: args.plan,
            amountMxn: price,
            reference,
            payerName: args.payerName.trim(),
            transferKey: args.transferKey.trim(),
            proofBlobKey,
            status: "pendiente",
          })
          .returning({ id: schema.paymentVerifications.id });
        await notifyUser(ctx, db, args.userId, "payment", `Recibimos tu comprobante SPEI de ${moneyFmt(price)} por tu membresía (referencia ${reference}). Está EN VERIFICACIÓN: se activará en cuanto KYVA confirme que el dinero llegó.`, "membership", { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Recibimos tu comprobante SPEI de ${moneyFmt(price)} por tu membresía (referencia ${reference}). Está EN VERIFICACIÓN: se activará en cuanto KYVA confirme que el dinero llegó.` });
        const admins = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin"));
        for (const a of admins) {
          await notify(db, a.id, "payment", `Membresía SPEI por verificar: ${moneyFmt(price)} (referencia ${reference}). Revisa el comprobante en KYVA ADMIN → Verificación de pagos.`, "admin");
        }
        ctx.invalidateQueries();
        return { subscription: null, reference, pendingVerification: true, verificationId: v!.id };
      }
      const reference = ref("KYVA-SUB");
      // Subscriptions go 100% to KYVA (no professional split): the full
      // amount is recorded as platform revenue on the payment row.
      await db.insert(schema.payments).values({
        userId: args.userId,
        kind: "subscription",
        plan: args.plan,
        amount: price,
        method: args.method,
        status: "confirmed_test",
        reference,
        commissionMxn: price,
        proNetMxn: 0,
      });
      const now = new Date();
      const end = new Date(now.getTime() + 30 * 864e5);
      // Reactivate a cancelled row if one exists.
      const cancelled = await db
        .select()
        .from(schema.subscriptions)
        .where(and(eq(schema.subscriptions.userId, args.userId), eq(schema.subscriptions.plan, args.plan), eq(schema.subscriptions.status, "cancelled")))
        .limit(1);
      let sub: typeof schema.subscriptions.$inferSelect;
      if (cancelled[0]) {
        const [s] = await db
          .update(schema.subscriptions)
          .set({ status: "active", startedAt: now, currentPeriodEnd: end })
          .where(eq(schema.subscriptions.id, cancelled[0].id))
          .returning();
        sub = s!;
      } else {
        const [s] = await db
          .insert(schema.subscriptions)
          .values({ userId: args.userId, plan: args.plan, status: "active", priceMxn: price, startedAt: now, currentPeriodEnd: end })
          .returning();
        sub = s!;
      }
      await notifyUser(ctx, db, args.userId, "subscription", `Tu membresía ${planDisplayName(args.plan)} está activa hasta el ${end.toLocaleDateString("es-MX")}.`, "membership", { kind: "subscription", subject: "Tu membresía KYVA", bodyText: `Tu membresía ${planDisplayName(args.plan)} está activa hasta el ${end.toLocaleDateString("es-MX")}.` });
      ctx.invalidateQueries();
      return { subscription: toSub(sub), reference, pendingVerification: false, verificationId: 0 };
    },
  }),

  cancelSubscription: defineAction({
    description: "Cancels a KYVA membership (it stays usable until the end of the paid period).",
    request: z.object({
      userId: z.number().int().positive(),
      subscriptionId: z.number().int().positive(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, args.subscriptionId)).limit(1);
      await assertAccountActive(db, args.userId);
      if (!rows[0] || rows[0].userId !== args.userId) throw new Error("Membresía no encontrada.");
      await db.update(schema.subscriptions).set({ status: "cancelled" }).where(eq(schema.subscriptions.id, args.subscriptionId));
      await notifyUser(ctx, db, args.userId, "subscription", "Cancelaste tu membresía. Seguirá activa hasta el fin del periodo pagado y no se harán más cargos.", "membership", { kind: "subscription", subject: "Tu membresía KYVA", bodyText: "Cancelaste tu membresía. Seguirá activa hasta el fin del periodo pagado y no se harán más cargos." });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  // ---------- role switching (membership rule) ----------
  // Memberships are per role and never transfer. A member who wants to
  // work in the other role has exactly two paths, both explained in the
  // UI before anything happens: (1) also activate the other role's
  // membership — with both active this action is a clean switch that
  // erases nothing; (2) switch for free — this action cancels the
  // source role's membership and PERMANENTLY deletes the data the user
  // created in that role (professional profile + its services, or their
  // open client requests with the proposals on them). Contracts and
  // payment records are never deleted: they are the other party's
  // records too, and the dialog says so before confirming.
  switchRole: defineAction({
    description: "Switches the account's active role (client ↔ professional) under the per-role membership rule: if the target role's membership is already active nothing is erased; otherwise the source role's membership is cancelled and its role data (professional profile and services, or open client requests) is permanently deleted, exactly as the user confirmed in the role-switch dialog.",
    request: z.object({
      userId: z.number().int().positive(),
      targetRole: z.enum(["client", "professional"]),
      confirmErase: z.literal(true),
    }),
    response: z.object({
      ok: z.literal(true),
      erased: z.boolean(),
      deletedServices: z.number(),
      deletedRequests: z.number(),
      cancelledPlan: z.string(),
    }),
    async handler(ctx, args): Promise<{ ok: true; erased: boolean; deletedServices: number; deletedRequests: number; cancelledPlan: string }> {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "switch_role", 5, 1440);
      const userRows = await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1);
      const u = userRows[0];
      if (!u) throw new Error("Cuenta no encontrada.");
      if (u.accountType === "admin") throw new Error("La cuenta administradora no cambia de rol.");
      // A company NEVER goes through role switching: its identity is
      // both sides at once (KYVA BUSINESS), and switching would erase
      // the company profile and services or its requests — the account
      // itself would stop being a company. Companies use both sides
      // from their panel instead.
      if (u.accountType === "company") throw new Error("Las cuentas de empresa no cambian de rol: con KYVA BUSINESS usas ambos lados — solicitar y ofrecer — sin cambiar nada.");
      const target = args.targetRole;
      const source: "client" | "professional" = target === "client" ? "professional" : "client";
      // Path 1: the target role's membership is already paid — clean
      // switch, both roles stay alive, nothing is erased.
      const targetSub = await activeSub(db, args.userId, target);
      if (targetSub) {
        await db.update(schema.users).set({ accountType: target }).where(eq(schema.users.id, args.userId));
        await notifyUser(ctx, db, args.userId, "account", `Ahora estás usando KYVA como ${target === "client" ? "cliente" : "profesional"}. Conservas las membresías de ambos roles y puedes cambiar cuando quieras.`, "account", { kind: "account", subject: "Tu cuenta KYVA", bodyText: `Ahora estás usando KYVA como ${target === "client" ? "cliente" : "profesional"}. Conservas las membresías de ambos roles y puedes cambiar cuando quieras.` });
        ctx.invalidateQueries();
        return { ok: true, erased: false, deletedServices: 0, deletedRequests: 0, cancelledPlan: "" };
      }
      // Path 2: free switch — cancel the source membership and erase
      // the source role's data permanently (the user confirmed this in
      // the dialog; there is no undo and no recovery).
      let deletedServices = 0;
      let deletedRequests = 0;
      if (source === "professional") {
        const profRows = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, args.userId)).limit(1);
        const prof = profRows[0];
        if (prof) {
          const svc = await db.select().from(schema.services).where(eq(schema.services.profileId, prof.id));
          deletedServices = svc.length;
          await db.delete(schema.services).where(eq(schema.services.profileId, prof.id));
          await db.delete(schema.profileViews).where(eq(schema.profileViews.profileId, prof.id));
          await db.delete(schema.favorites).where(eq(schema.favorites.profileId, prof.id));
          await db.update(schema.bookings).set({ profileId: null }).where(eq(schema.bookings.profileId, prof.id));
          await db.delete(schema.profiles).where(eq(schema.profiles.id, prof.id));
        }
      } else {
        const openReqs = await db
          .select()
          .from(schema.requests)
          .where(and(eq(schema.requests.clientId, args.userId), eq(schema.requests.status, "open")));
        deletedRequests = openReqs.length;
        for (const r of openReqs) {
          await db.delete(schema.proposals).where(eq(schema.proposals.requestId, r.id));
          await db.delete(schema.requests).where(eq(schema.requests.id, r.id));
        }
      }
      const sourceSub = await activeSub(db, args.userId, source);
      let cancelledPlan = "";
      if (sourceSub) {
        await db.update(schema.subscriptions).set({ status: "cancelled" }).where(eq(schema.subscriptions.id, sourceSub.id));
        cancelledPlan = source;
      }
      await db.update(schema.users).set({ accountType: target }).where(eq(schema.users.id, args.userId));
      await notifyUser(ctx, db, args.userId, "account", source === "professional"
          ? "Cambiaste al rol de cliente: tu perfil de proveedor y sus servicios se eliminaron de forma permanente y tu membresía KYVA PROFESSIONAL se canceló."
          : "Cambiaste al rol de profesional: tus solicitudes abiertas como cliente se eliminaron de forma permanente y tu membresía KYVA CLIENT se canceló.", "", { kind: "account", subject: "Tu cuenta KYVA", bodyText: source === "professional"
          ? "Cambiaste al rol de cliente: tu perfil de proveedor y sus servicios se eliminaron de forma permanente y tu membresía KYVA PROFESSIONAL se canceló."
          : "Cambiaste al rol de profesional: tus solicitudes abiertas como cliente se eliminaron de forma permanente y tu membresía KYVA CLIENT se canceló." });
      ctx.invalidateQueries();
      return { ok: true, erased: true, deletedServices, deletedRequests, cancelledPlan };
    },
  }),

  // ---------- payments & wallet ----------

  myPayments: defineAction({
    description: "Lists the client's KYVA PAY payment history (services and subscriptions) with receipts.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      payments: z.array(
        z.object({
          id: z.number(),
          kind: z.string(),
          plan: z.string(),
          amount: z.number(),
          method: z.string(),
          status: z.string(),
          reference: z.string(),
          counterpartyName: z.string(),
          contractTitle: z.string(),
          commissionMxn: z.number(),
          proNetMxn: z.number(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.payments).where(eq(schema.payments.userId, args.userId)).orderBy(desc(schema.payments.id));
      const out = [];
      for (const p of rows) {
        let counterpartyName = "";
        let contractTitle = "";
        if (p.counterpartyId) {
          const u = await db.select().from(schema.users).where(eq(schema.users.id, p.counterpartyId)).limit(1);
          counterpartyName = u[0]?.name ?? "";
        }
        if (p.contractId) {
          const c = await db.select().from(schema.contracts).where(eq(schema.contracts.id, p.contractId)).limit(1);
          contractTitle = c[0]?.title ?? "";
        }
        out.push({
          id: p.id, kind: p.kind, plan: p.plan, amount: p.amount, method: p.method, status: p.status,
          reference: p.reference, counterpartyName, contractTitle,
          commissionMxn: p.commissionMxn, proNetMxn: p.proNetMxn, createdAt: p.createdAt.toISOString(),
        });
      }
      return { payments: out };
    },
  }),

  wallet: defineAction({
    description: "KYVA WALLET: the professional's received payments with the Stripe Connect split (95% net to the professional, 5% KYVA commission), each with its guaranteed-settlement status and folio from the payouts ledger, totals and payout-account status. KYVA does not custody funds: settlements are ledger obligations paid out through Stripe Connect.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      received: z.array(
        z.object({
          id: z.number(),
          amount: z.number(),
          commissionMxn: z.number(),
          proNetMxn: z.number(),
          method: z.string(),
          status: z.string(),
          reference: z.string(),
          payoutStatus: z.string(),
          payoutReference: z.string(),
          clientName: z.string(),
          contractTitle: z.string(),
          contractStatus: z.string(),
          createdAt: z.string(),
        }),
      ),
      totalReceived: z.number(),
      totalGuaranteed: z.number(),
      guaranteedCount: z.number(),
      totalHeld: z.number(),
      heldCount: z.number(),
      totalGross: z.number(),
      totalCommission: z.number(),
      pendingContracts: z.number(),
      completedContracts: z.number(),
      payout: z.object({
        provider: z.string(),
        providerConnected: z.boolean(),
        liveCharges: z.boolean(),
        mode: z.string(),
        hasAccount: z.boolean(),
        payoutsEnabled: z.boolean(),
        requested: z.boolean(),
      }),
      balance: z.number(),
      depositFeeRate: z.number(),
      deposits: z.array(
        z.object({
          id: z.number(),
          grossMxn: z.number(),
          feeMxn: z.number(),
          netMxn: z.number(),
          method: z.string(),
          status: z.string(),
          reference: z.string(),
          createdAt: z.string(),
        }),
      ),
      totalDepositFees: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await processEscrowAutoReleases(db, ctx);
      const rows = await db
        .select()
        .from(schema.payments)
        .where(and(eq(schema.payments.counterpartyId, args.userId), eq(schema.payments.kind, "service")))
        .orderBy(desc(schema.payments.id));
      // The settlement ledger is the source of truth for what the
      // professional is owed: every received payment joins its payout
      // row (folio + guaranteed/reversed status) by payment id.
      const payoutRows = await db
        .select()
        .from(schema.payouts)
        .where(eq(schema.payouts.professionalId, args.userId));
      const payoutByPayment = new Map(payoutRows.map((po) => [po.paymentId, po]));
      const received = [];
      let totalNet = 0;
      let totalGross = 0;
      let totalCommission = 0;
      let totalGuaranteed = 0;
      let guaranteedCount = 0;
      let totalHeld = 0;
      let heldCount = 0;
      for (const p of rows) {
        const client = await db.select().from(schema.users).where(eq(schema.users.id, p.userId)).limit(1);
        const contract = p.contractId
          ? (await db.select().from(schema.contracts).where(eq(schema.contracts.id, p.contractId)).limit(1))[0]
          : undefined;
        // Payments recorded before the split model existed carry 0/0;
        // derive their split for display so the wallet never shows $0 net.
        const eff = p.commissionMxn > 0 || p.proNetMxn > 0
          ? { commission: p.commissionMxn, proNet: p.proNetMxn }
          : splitServicePayment(p.amount);
        if (p.status === "confirmed_test") {
          totalNet += eff.proNet;
          totalGross += p.amount;
          totalCommission += eff.commission;
        }
        const po = payoutByPayment.get(p.id);
        if (po && po.status === "guaranteed") {
          totalGuaranteed += po.netMxn;
          guaranteedCount += 1;
        }
        if (po && po.status === "held") {
          totalHeld += po.netMxn;
          heldCount += 1;
        }
        received.push({
          id: p.id, amount: p.amount, commissionMxn: eff.commission, proNetMxn: eff.proNet,
          method: p.method, status: p.status, reference: p.reference,
          payoutStatus: po?.status ?? "", payoutReference: po?.reference ?? "",
          clientName: client[0]?.name ?? "", contractTitle: contract?.title ?? "", contractStatus: contract?.status ?? "",
          createdAt: p.createdAt.toISOString(),
        });
      }
      const myContracts = await db.select().from(schema.contracts).where(eq(schema.contracts.professionalId, args.userId));
      const profRows = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, args.userId)).limit(1);
      const prof = profRows[0];
      const me = await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1);
      const depRows = await db
        .select()
        .from(schema.walletDeposits)
        .where(eq(schema.walletDeposits.userId, args.userId))
        .orderBy(desc(schema.walletDeposits.id));
      return {
        received,
        totalReceived: totalNet,
        totalGuaranteed,
        guaranteedCount,
        totalHeld,
        heldCount,
        totalGross,
        totalCommission,
        pendingContracts: myContracts.filter((c) => c.status === "pending_payment").length,
        completedContracts: myContracts.filter((c) => c.status === "completed").length,
        payout: {
          provider: PAYMENT_PROVIDER.name,
          providerConnected: PAYMENT_PROVIDER.accountConnected,
          liveCharges: PAYMENT_PROVIDER.liveCharges,
          mode: PAYMENT_PROVIDER.mode,
          hasAccount: (prof?.stripeAccountId ?? "") !== "",
          payoutsEnabled: prof?.payoutsEnabled ?? false,
          requested: prof?.payoutRequestedAt != null,
        },
        balance: me[0]?.walletBalanceMxn ?? 0,
        depositFeeRate: WALLET_DEPOSIT_FEE_RATE,
        deposits: depRows.map((d) => ({
          id: d.id, grossMxn: d.grossMxn, feeMxn: d.feeMxn, netMxn: d.netMxn,
          method: d.method, status: d.status, reference: d.reference,
          createdAt: d.createdAt.toISOString(),
        })),
        totalDepositFees: depRows.reduce((a, d) => a + d.feeMxn, 0),
      };
    },
  }),

  depositWallet: defineAction({
    description: "Funds the client's KYVA WALLET: a transparent 2% deposit fee goes to KYVA and the net is credited to the wallet balance. KYVA PAY test mode — a recorded test deposit, no real charge.",
    request: z.object({
      userId: z.number().int().positive(),
      amount: z.number().int().min(50).max(100000),
      method: z.enum(["card", "spei"]).default("card"),
      // SPEI only (antifraud): sender name, tracking key and receipt
      // image — the deposit is only credited once KYVA verifies the
      // transfer really arrived.
      payerName: z.string().trim().max(120).default(""),
      transferKey: z.string().trim().max(60).default(""),
      proofImage: z
        .object({ dataBase64: z.string().min(100).max(8_000_000), mimeType: z.string().max(40) })
        .optional(),
    }),
    response: z.object({ depositId: z.number(), reference: z.string(), grossMxn: z.number(), feeMxn: z.number(), netMxn: z.number(), balance: z.number(), pendingVerification: z.boolean(), verificationId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "wallet_deposit", 10, 60);
      if (args.method === "spei") {
        await requireVerifiedIdentity(db, args.userId);
        if (args.payerName.trim().length < 5) throw new Error("Escribe el nombre completo tal como aparece en la cuenta bancaria desde la que transferiste.");
        if (!args.proofImage) throw new Error("Sube el comprobante de tu transferencia SPEI: sin comprobante el depósito no puede verificarse.");
        // Idempotency (QA E-OBS-1): a retry after a 500 must not open a
        // second pending verification for the same transfer — the first
        // proof is already on file.
        const dupVerif = await db
          .select()
          .from(schema.paymentVerifications)
          .where(and(
            eq(schema.paymentVerifications.userId, args.userId),
            eq(schema.paymentVerifications.kind, "wallet_deposit"),
            eq(schema.paymentVerifications.amountMxn, args.amount),
            eq(schema.paymentVerifications.status, "pendiente"),
          ))
          .orderBy(desc(schema.paymentVerifications.id))
          .limit(1);
        const recentVerif = dupVerif[0];
        if (recentVerif?.createdAt && Date.now() - recentVerif.createdAt.getTime() <= 10 * 60_000) {
          const meDup = (await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1))[0];
          return { depositId: 0, reference: recentVerif.reference, grossMxn: args.amount, feeMxn: Math.round(args.amount * WALLET_DEPOSIT_FEE_RATE), netMxn: args.amount - Math.round(args.amount * WALLET_DEPOSIT_FEE_RATE), balance: meDup?.walletBalanceMxn ?? 0, pendingVerification: true, verificationId: recentVerif.id };
        }
        const bytes = decodeImageUpload(args.proofImage.dataBase64, args.proofImage.mimeType);
        const proofBlobKey = unguessableBlobKey("payment-proofs", args.userId, "proof");
        await ctx.blobs.put(proofBlobKey, bytes, { contentType: args.proofImage.mimeType });
        const reference = ref("KYVA-WALLET");
        const [v] = await db
          .insert(schema.paymentVerifications)
          .values({
            userId: args.userId,
            channel: "spei",
            kind: "wallet_deposit",
            amountMxn: args.amount,
            reference,
            payerName: args.payerName.trim(),
            transferKey: args.transferKey.trim(),
            proofBlobKey,
            status: "pendiente",
          })
          .returning({ id: schema.paymentVerifications.id });
        const meRow = await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1);
        await bestEffort("depositWallet spei notify", () =>
          notifyUser(ctx, db, args.userId, "payment", `Recibimos tu comprobante SPEI de depósito de ${moneyFmt(args.amount)} (referencia ${reference}). Está EN VERIFICACIÓN: se acreditará a tu KYVA WALLET en cuanto KYVA confirme que el dinero llegó.`, "wallet", { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Recibimos tu comprobante SPEI de depósito de ${moneyFmt(args.amount)} (referencia ${reference}). Está EN VERIFICACIÓN: se acreditará a tu KYVA WALLET en cuanto KYVA confirme que el dinero llegó.` }));
        const admins = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin"));
        for (const a of admins) {
          await bestEffort("depositWallet spei admin notify", () =>
            notify(db, a.id, "payment", `Depósito SPEI por verificar: ${moneyFmt(args.amount)} a KYVA WALLET (referencia ${reference}). Revisa el comprobante en KYVA ADMIN → Verificación de pagos.`, "admin"));
        }
        ctx.invalidateQueries();
        return { depositId: 0, reference, grossMxn: args.amount, feeMxn: Math.round(args.amount * WALLET_DEPOSIT_FEE_RATE), netMxn: args.amount - Math.round(args.amount * WALLET_DEPOSIT_FEE_RATE), balance: meRow[0]?.walletBalanceMxn ?? 0, pendingVerification: true, verificationId: v!.id };
      }
      const feeMxn = Math.round(args.amount * WALLET_DEPOSIT_FEE_RATE);
      const netMxn = args.amount - feeMxn;
      const reference = ref("KYVA-WALLET");
      // Idempotency (QA E-OBS-1): the deposit is credited BEFORE the
      // confirmation notify — a retry after a 500 used to credit the
      // same deposit twice. A matching deposit inside 10 minutes is
      // returned as-is, with the current balance.
      const dupDeposit = await db
        .select()
        .from(schema.walletDeposits)
        .where(and(
          eq(schema.walletDeposits.userId, args.userId),
          eq(schema.walletDeposits.grossMxn, args.amount),
          eq(schema.walletDeposits.method, args.method),
        ))
        .orderBy(desc(schema.walletDeposits.id))
        .limit(1);
      const recentDeposit = dupDeposit[0];
      if (recentDeposit?.createdAt && Date.now() - recentDeposit.createdAt.getTime() <= 10 * 60_000) {
        const meDup = (await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1))[0];
        return { depositId: recentDeposit.id, reference: recentDeposit.reference, grossMxn: recentDeposit.grossMxn, feeMxn: recentDeposit.feeMxn, netMxn: recentDeposit.netMxn, balance: meDup?.walletBalanceMxn ?? 0, pendingVerification: false, verificationId: 0 };
      }
      const [d] = await db
        .insert(schema.walletDeposits)
        .values({ userId: args.userId, grossMxn: args.amount, feeMxn, netMxn, method: args.method, reference })
        .returning({ id: schema.walletDeposits.id });
      const me = await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1);
      const balance = (me[0]?.walletBalanceMxn ?? 0) + netMxn;
      await db.update(schema.users).set({ walletBalanceMxn: balance }).where(eq(schema.users.id, args.userId));
      await bestEffort("depositWallet notify", () =>
        notifyUser(ctx, db, args.userId, "payment", `Depósito a tu KYVA WALLET (entorno de pruebas): ${args.amount.toLocaleString("es-MX")} MXN, cargo por depósito 2%: ${feeMxn.toLocaleString("es-MX")} MXN, acreditado: ${netMxn.toLocaleString("es-MX")} MXN. Comprobante ${reference}.`, "wallet", { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Depósito a tu KYVA WALLET (entorno de pruebas): ${args.amount.toLocaleString("es-MX")} MXN, cargo por depósito 2%: ${feeMxn.toLocaleString("es-MX")} MXN, acreditado: ${netMxn.toLocaleString("es-MX")} MXN. Comprobante ${reference}.` }));
      ctx.invalidateQueries();
      return { depositId: d!.id, reference, grossMxn: args.amount, feeMxn, netMxn, balance, pendingVerification: false, verificationId: 0 };
    },
  }),

  requestStripeOnboarding: defineAction({
    description: "Records a professional's request to connect their Stripe Connect payout account. KYVA never collects card or bank numbers; onboarding happens on Stripe-hosted pages once the platform account is connected.",
    request: z.object({ userId: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const profRows = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, args.userId)).limit(1);
      const prof = profRows[0];
      if (!prof) throw new Error("Primero crea tu perfil profesional.");
      await assertAccountActive(db, args.userId);
      if (prof.payoutRequestedAt) return { ok: true as const };
      await db.update(schema.profiles).set({ payoutRequestedAt: new Date() }).where(eq(schema.profiles.id, prof.id));
      const admins = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin"));
      for (const a of admins) {
        await notify(db, a.id, "payment", `Solicitud de conexión de cobros (Stripe Connect): el usuario #${args.userId} pidió vincular su cuenta de liquidación.`, "admin");
      }
      await notifyUser(ctx, db, args.userId, "payment", "Recibimos tu solicitud para conectar tus cobros con Stripe Connect. La cuenta de la plataforma ya está conectada; cuando se active el cobro real completarás tu registro seguro directamente en Stripe (KYVA nunca te pedirá tu tarjeta o cuenta bancaria por chat). Por ahora KYVA PAY sigue en modo de pruebas y no se mueve dinero real.", "wallet", { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: "Recibimos tu solicitud para conectar tus cobros con Stripe Connect. La cuenta de la plataforma ya está conectada; cuando se active el cobro real completarás tu registro seguro directamente en Stripe (KYVA nunca te pedirá tu tarjeta o cuenta bancaria por chat). Por ahora KYVA PAY sigue en modo de pruebas y no se mueve dinero real." });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  // ---------- Mercado Pago: card / MP account / OXXO cash ----------

  mpStatus: defineAction({
    description: "Mercado Pago rail status for the checkout: provider, test/live mode, whether the owner has connected his Mercado Pago credentials in KYVA ADMIN, and the OXXO slip validity window.",
    request: z.object({}),
    response: z.object({
      provider: z.string(),
      mode: z.string(),
      liveCharges: z.boolean(),
      credentialsConnected: z.boolean(),
      oxxoExpiryHours: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const token = await getSetting(db, "mp_access_token");
      const pub = await getSetting(db, "mp_public_key");
      return {
        provider: MP_PROVIDER.name,
        mode: MP_PROVIDER.mode,
        liveCharges: MP_PROVIDER.liveCharges,
        credentialsConnected: token !== "" && pub !== "",
        oxxoExpiryHours: MP_PROVIDER.oxxoExpiryHours,
      };
    },
  }),

  createMpPayment: defineAction({
    description: "Creates a Mercado Pago payment for a contract, a membership or a KYVA WALLET deposit. Card and MP-account payments confirm immediately in test mode and apply their effects at once; OXXO creates a pending payment slip (ticket number + barcode digits) with a 72-hour expiry and applies nothing until the cash payment is confirmed.",
    request: z.object({
      userId: z.number().int().positive(),
      purpose: z.enum(["contract", "subscription", "wallet_deposit"]),
      contractId: z.number().int().positive().optional(),
      plan: z.enum(["client", "professional", "company"]).optional(),
      amount: z.number().int().min(50).max(100000).optional(),
      mpMethod: z.enum(["card", "account", "oxxo"]),
    }),
    response: z.object({
      mpPaymentId: z.number(),
      reference: z.string(),
      status: z.string(),
      amountMxn: z.number(),
      oxxoTicket: z.string(),
      expiresAt: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "mp_payment", 15, 60);
      // Antifraud gate (owner rule): the whole Mercado Pago rail —
      // card, MP account and OXXO cash alike — requires a verified
      // legal identity on file, so every payment on this rail is tied
      // to an identified person.
      await requireVerifiedIdentity(db, args.userId);
      let amountMxn = 0;
      let contractId: number | null = null;
      let plan = "";
      if (args.purpose === "contract") {
        if (!args.contractId) throw new Error("Falta la contratación a pagar.");
        const rows = await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1);
        const c = rows[0];
        if (!c || c.clientId !== args.userId) throw new Error("Contratación no encontrada.");
        if (c.status !== "pending_payment") throw new Error("Esta contratación ya no está pendiente de pago.");
        await assertCounterpartyActive(db, c.professionalId);
        const existing = await db
          .select()
          .from(schema.payments)
          .where(and(eq(schema.payments.contractId, c.id), eq(schema.payments.status, "confirmed_test")));
        if (existing.length > 0) throw new Error("Este pago ya fue registrado (protección contra pagos duplicados).");
        if (await hasPendingVerification(db, args.userId, "contract", c.id, null)) {
          throw new Error("Ya tienes un pago SPEI en verificación para esta contratación. Espera la revisión de KYVA antes de pagar por otro canal.");
        }
        amountMxn = c.amount;
        contractId = c.id;
      } else if (args.purpose === "subscription") {
        if (!args.plan) throw new Error("Falta la membresía a activar.");
        // KYVA BUSINESS is for company accounts only (see subscribe).
        if (args.plan === "company") {
          const u = (await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1))[0];
          if (!u || u.accountType !== "company") throw new Error("KYVA BUSINESS es solo para cuentas de empresa.");
        }
        const current = await activeSub(db, args.userId, args.plan);
        if (current) throw new Error("Ya tienes esta membresía activa.");
        amountMxn = priceForPlan(args.plan);
        plan = args.plan;
      } else {
        if (!args.amount) throw new Error("Escribe el monto del depósito.");
        amountMxn = args.amount;
      }
      // One live OXXO slip per operation: re-asking for the same
      // contract/plan/deposit returns the existing pending slip
      // instead of stacking duplicates at the store counter.
      if (args.mpMethod === "oxxo") {
        await expireMpPayments(db);
        const pending = await db
          .select()
          .from(schema.mpPayments)
          .where(and(eq(schema.mpPayments.userId, args.userId), eq(schema.mpPayments.status, "pending"), eq(schema.mpPayments.mpMethod, "oxxo")));
        const dupe = pending.find(
          (p) =>
            p.purpose === args.purpose &&
            (args.purpose !== "contract" || p.contractId === contractId) &&
            (args.purpose !== "subscription" || p.plan === plan) &&
            (args.purpose !== "wallet_deposit" || p.amountMxn === amountMxn),
        );
        if (dupe) {
          return {
            mpPaymentId: dupe.id,
            reference: dupe.reference,
            status: dupe.status,
            amountMxn: dupe.amountMxn,
            oxxoTicket: dupe.oxxoTicket,
            expiresAt: dupe.expiresAt ? dupe.expiresAt.toISOString() : "",
          };
        }
      }
      const reference = ref("KYVA-MP");
      const now = new Date();
      const expiresAt = args.mpMethod === "oxxo" ? new Date(now.getTime() + MP_PROVIDER.oxxoExpiryHours * 3600_000) : null;
      const [row] = await db
        .insert(schema.mpPayments)
        .values({
          userId: args.userId,
          purpose: args.purpose,
          contractId,
          plan,
          amountMxn,
          mpMethod: args.mpMethod,
          status: "pending",
          reference,
          oxxoTicket: args.mpMethod === "oxxo" ? oxxoTicketNumber() : "",
          expiresAt,
        })
        .returning();
      const mp = row!;
      if (args.mpMethod !== "oxxo") {
        // Card / MP account: in test mode the charge confirms at once,
        // exactly like the KYVA PAY card flow.
        await confirmMpPaymentRow(db, mp, ctx);
        ctx.invalidateQueries();
        return { mpPaymentId: mp.id, reference, status: "confirmed_test", amountMxn, oxxoTicket: "", expiresAt: "" };
      }
      await notifyUser(ctx, db, args.userId, "payment", `Tu ficha de pago OXXO (entorno de pruebas) quedó generada: ${moneyFmt(amountMxn)} con la referencia ${mp.oxxoTicket}. Vence el ${expiresAt!.toLocaleString("es-MX")}; tu pago queda pendiente hasta que se confirme el depósito en tienda.`, "payments", { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Tu ficha de pago OXXO (entorno de pruebas) quedó generada: ${moneyFmt(amountMxn)} con la referencia ${mp.oxxoTicket}. Vence el ${expiresAt!.toLocaleString("es-MX")}; tu pago queda pendiente hasta que se confirme el depósito en tienda.` });
      ctx.invalidateQueries();
      return {
        mpPaymentId: mp.id,
        reference,
        status: "pending",
        amountMxn,
        oxxoTicket: mp.oxxoTicket,
        expiresAt: expiresAt!.toISOString(),
      };
    },
  }),

  confirmMpPayment: defineAction({
    description: "The payer reports an OXXO cash payment by uploading the store receipt (comprobante) and the name on it: the payment moves to EN VERIFICACIÓN and NOTHING is settled on the payer's word. KYVA ADMIN verifies the receipt against the slip (amount, ticket reference, verified identity) and only then are the effects applied (contract settlement, membership or wallet credit). In production the same approval is what Mercado Pago's webhook confirms automatically; the manual review is the anti-fraud gate for cash. Expired slips can never enter verification.",
    request: z.object({
      userId: z.number().int().positive(),
      mpPaymentId: z.number().int().positive(),
      payerName: z.string().trim().max(120).default(""),
      transferKey: z.string().trim().max(60).default(""),
      proofImage: z
        .object({ dataBase64: z.string().min(100).max(8_000_000), mimeType: z.string().max(40) })
        .optional(),
    }),
    response: z.object({ ok: z.literal(true), status: z.string() }),
    async handler(ctx, args): Promise<{ ok: true; status: string }> {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await expireMpPayments(db);
      const rows = await db.select().from(schema.mpPayments).where(eq(schema.mpPayments.id, args.mpPaymentId)).limit(1);
      const mp = rows[0];
      if (!mp || mp.userId !== args.userId) throw new Error("Pago no encontrado.");
      if (mp.status === "confirmed_test") return { ok: true as const, status: mp.status };
      if (mp.status === "expired") throw new Error("Esta ficha de OXXO ya venció. Genera una nueva para pagar.");
      if (mp.status === "en_verificacion") throw new Error("Este pago ya está en verificación: KYVA está revisando tu comprobante. Te avisaremos en cuanto se apruebe o se rechace.");
      if (mp.status !== "pending") throw new Error("Este pago ya no puede confirmarse.");
      await requireVerifiedIdentity(db, args.userId);
      if (args.payerName.trim().length < 5) throw new Error("Escribe el nombre completo de quien pagó en el OXXO, tal como aparece en el comprobante de la tienda.");
      if (!args.proofImage) throw new Error("Sube la foto o captura de tu comprobante de pago de OXXO: sin comprobante el pago en efectivo no puede verificarse.");
      const bytes = decodeImageUpload(args.proofImage.dataBase64, args.proofImage.mimeType);
      const proofBlobKey = unguessableBlobKey("payment-proofs", args.userId, "proof");
      await ctx.blobs.put(proofBlobKey, bytes, { contentType: args.proofImage.mimeType });
      const [v] = await db
        .insert(schema.paymentVerifications)
        .values({
          userId: args.userId,
          channel: "oxxo",
          kind: mp.purpose,
          contractId: mp.contractId,
          mpPaymentId: mp.id,
          plan: mp.plan,
          amountMxn: mp.amountMxn,
          reference: mp.reference,
          payerName: args.payerName.trim(),
          transferKey: args.transferKey.trim() || mp.oxxoTicket,
          proofBlobKey,
          status: "pendiente",
        })
        .returning({ id: schema.paymentVerifications.id });
      await db.update(schema.mpPayments).set({ status: "en_verificacion", updatedAt: new Date() }).where(eq(schema.mpPayments.id, mp.id));
      await notifyUser(ctx, db, args.userId, "payment", `Recibimos tu comprobante de pago en OXXO de ${moneyFmt(mp.amountMxn)} (referencia ${mp.reference}). Está EN VERIFICACIÓN: KYVA confirmará que el efectivo llegó antes de aplicar tu pago. Verificación #${v!.id}.`, "payments", { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Recibimos tu comprobante de pago en OXXO de ${moneyFmt(mp.amountMxn)} (referencia ${mp.reference}). Está EN VERIFICACIÓN: KYVA confirmará que el efectivo llegó antes de aplicar tu pago. Verificación #${v!.id}.` });
      const admins = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin"));
      for (const a of admins) {
        await notify(db, a.id, "payment", `Pago en OXXO por verificar: ${moneyFmt(mp.amountMxn)} (referencia ${mp.reference}, ficha ${mp.oxxoTicket}). Revisa el comprobante en KYVA ADMIN → Verificación de pagos.`, "admin");
      }
      ctx.invalidateQueries();
      return { ok: true as const, status: "en_verificacion" };
    },
  }),

  // ---------- Antifraud: identity verification (KYC) ----------

  submitIdentityVerification: defineAction({
    description: "Submits (or resubmits) the user's legal identity for manual KYVA review: official document type, legal name, document number, CURP, address and the document's front/back images as owned blobs. A verified identity is REQUIRED to pay through SPEI, OXXO or Mercado Pago — the platform's anti-fraud / anti-money-laundering rule, for clients and professionals alike. The data is KYVA's legal evidence in case of fraud and is never public.",
    request: z.object({
      userId: z.number().int().positive(),
      docType: z.enum(["ine", "pasaporte", "licencia", "otro"]),
      legalName: z.string().trim().min(5).max(140),
      docNumber: z.string().trim().min(4).max(40),
      curp: z.string().trim().max(18).default(""),
      address: z.string().trim().min(10).max(300),
      frontImage: z.object({ dataBase64: z.string().min(100).max(8_000_000), mimeType: z.string().max(40) }),
      backImage: z
        .object({ dataBase64: z.string().min(100).max(8_000_000), mimeType: z.string().max(40) })
        .optional(),
    }),
    response: z.object({ id: z.number(), status: z.string() }),
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "identity_verification", 6, 1440);
      const curp = args.curp.trim().toUpperCase();
      if (curp !== "" && !/^[A-Z]{4}\d{6}[HM][A-ZÑ]{5}[A-Z0-9]\d$/.test(curp)) {
        throw new Error("La CURP no tiene un formato válido (18 caracteres: 4 letras, 6 dígitos de fecha, H/M, 5 letras y 2 caracteres). Revisa tu documento y vuelve a escribirla.");
      }
      const frontBytes = decodeImageUpload(args.frontImage.dataBase64, args.frontImage.mimeType);
      const frontBlobKey = unguessableBlobKey("identity", args.userId, "front");
      await ctx.blobs.put(frontBlobKey, frontBytes, { contentType: args.frontImage.mimeType });
      let backBlobKey = "";
      if (args.backImage) {
        const backBytes = decodeImageUpload(args.backImage.dataBase64, args.backImage.mimeType);
        backBlobKey = unguessableBlobKey("identity", args.userId, "back");
        await ctx.blobs.put(backBlobKey, backBytes, { contentType: args.backImage.mimeType });
      }
      const existing = await getIdentity(db, args.userId);
      const values = {
        docType: args.docType,
        legalName: args.legalName.trim(),
        docNumber: args.docNumber.trim(),
        curp,
        address: args.address.trim(),
        frontBlobKey,
        backBlobKey,
        status: "pendiente" as const,
        reviewNote: "",
        reviewedBy: null,
        reviewedAt: null,
        updatedAt: new Date(),
      };
      let id = existing?.id ?? 0;
      if (existing) {
        await db.update(schema.identityVerifications).set(values).where(eq(schema.identityVerifications.id, existing.id));
      } else {
        const [row] = await db.insert(schema.identityVerifications).values({ userId: args.userId, ...values }).returning({ id: schema.identityVerifications.id });
        id = row!.id;
      }
      await notifyUser(ctx, db, args.userId, "verification", "Recibimos tu documento de identidad: está EN REVISIÓN. En cuanto KYVA lo apruebe podrás pagar por SPEI, OXXO y Mercado Pago. Si algo no coincide, te diremos qué corregir.", "verification", { kind: "verification", subject: "Tu verificación en KYVA", bodyText: "Recibimos tu documento de identidad: está EN REVISIÓN. En cuanto KYVA lo apruebe podrás pagar por SPEI, OXXO y Mercado Pago. Si algo no coincide, te diremos qué corregir." });
      const admins = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin"));
      for (const a of admins) {
        await notify(db, a.id, "verification", `Nueva identidad por verificar (antifraude): usuario #${args.userId} subió su ${args.docType === "ine" ? "credencial de elector (INE)" : "documento oficial"}. Revísala en KYVA ADMIN → Identidades antifraude.`, "admin");
      }
      const idUser = (await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1))[0];
      await notifyKyvaForm(ctx, db, {
        form: "identity_verification",
        sourceId: id,
        subject: `[KYVA] Identidad antifraude por verificar: ${args.legalName}`,
        bodyText: [
          "Un usuario subió su documento oficial de identidad (antifraude). Revísalo en KYVA ADMIN → Identidades antifraude.",
          "",
          `Nombre legal: ${args.legalName}`,
          `Documento: ${args.docType} · Número: ${args.docNumber}`,
          `Cuenta: ${idUser?.name ?? ""} (${idUser?.email ?? ""})`,
          "La CURP, el domicilio y las imágenes del documento NO viajan por correo: están guardados en la plataforma para su revisión.",
        ].join("\n"),
        replyTo: idUser?.email,
      });
      ctx.invalidateQueries();
      return { id, status: "pendiente" };
    },
  }),

  myIdentityVerification: defineAction({
    description: "Returns the user's own legal-identity verification state (none, pendiente, verificada or rechazada) with the data they submitted and previews of their own document images.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      identity: z
        .object({
          id: z.number(),
          docType: z.string(),
          legalName: z.string(),
          docNumber: z.string(),
          curp: z.string(),
          address: z.string(),
          status: z.string(),
          reviewNote: z.string(),
          frontUrl: z.string(),
          backUrl: z.string(),
          updatedAt: z.string(),
        })
        .nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const idv = await getIdentity(db, args.userId);
      if (!idv) return { identity: null };
      return {
        identity: {
          id: idv.id,
          docType: idv.docType,
          legalName: idv.legalName,
          docNumber: idv.docNumber,
          curp: idv.curp,
          address: idv.address,
          status: idv.status,
          reviewNote: idv.reviewNote,
          frontUrl: await blobUrl(ctx, idv.frontBlobKey),
          backUrl: await blobUrl(ctx, idv.backBlobKey),
          updatedAt: idv.updatedAt.toISOString(),
        },
      };
    },
  }),

  myPaymentVerifications: defineAction({
    description: "Lists the user's own manual payment verifications (SPEI and OXXO) with their review state, so the payer can see what is still being verified, what was approved and what was rejected (and why).",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      verifications: z.array(
        z.object({
          id: z.number(),
          channel: z.string(),
          kind: z.string(),
          contractTitle: z.string(),
          plan: z.string(),
          amountMxn: z.number(),
          reference: z.string(),
          payerName: z.string(),
          status: z.string(),
          reviewNote: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.paymentVerifications)
        .where(eq(schema.paymentVerifications.userId, args.userId))
        .orderBy(desc(schema.paymentVerifications.id));
      const out = [];
      for (const v of rows) {
        let contractTitle = "";
        if (v.contractId) {
          const c = await db.select().from(schema.contracts).where(eq(schema.contracts.id, v.contractId)).limit(1);
          contractTitle = c[0]?.title ?? "";
        }
        out.push({
          id: v.id,
          channel: v.channel,
          kind: v.kind,
          contractTitle,
          plan: v.plan,
          amountMxn: v.amountMxn,
          reference: v.reference,
          payerName: v.payerName,
          status: v.status,
          reviewNote: v.reviewNote,
          createdAt: v.createdAt.toISOString(),
        });
      }
      return { verifications: out };
    },
  }),

  adminIdentityQueue: defineAction({
    description: "KYVA ADMIN anti-fraud queue: legal-identity submissions awaiting review (plus the most recent reviewed ones), with the document images, the legal data and the account behind each one. Admin accounts only.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({
      items: z.array(
        z.object({
          id: z.number(),
          userId: z.number(),
          userName: z.string(),
          userEmail: z.string(),
          accountType: z.string(),
          docType: z.string(),
          legalName: z.string(),
          docNumber: z.string(),
          curp: z.string(),
          address: z.string(),
          frontUrl: z.string(),
          backUrl: z.string(),
          status: z.string(),
          reviewNote: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const rows = await db.select().from(schema.identityVerifications).orderBy(desc(schema.identityVerifications.id)).limit(60);
      const out = [];
      for (const r of rows) {
        const u = (await db.select().from(schema.users).where(eq(schema.users.id, r.userId)).limit(1))[0];
        out.push({
          id: r.id,
          userId: r.userId,
          userName: u?.name ?? "",
          userEmail: u?.email ?? "",
          accountType: u?.accountType ?? "",
          docType: r.docType,
          legalName: r.legalName,
          docNumber: r.docNumber,
          curp: r.curp,
          address: r.address,
          frontUrl: await blobUrl(ctx, r.frontBlobKey),
          backUrl: await blobUrl(ctx, r.backBlobKey),
          status: r.status,
          reviewNote: r.reviewNote,
          createdAt: r.createdAt.toISOString(),
        });
      }
      return { items: out };
    },
  }),

  adminReviewIdentityVerification: defineAction({
    description: "KYVA ADMIN approves or rejects a legal-identity (KYC) submission. Approval marks the identity verificada (and lights the profile's identity-verified badge) so the account can pay through SPEI, OXXO and Mercado Pago; rejection records the reason the user must fix. Admin accounts only.",
    request: z.object({
      adminId: z.number().int().positive(),
      identityId: z.number().int().positive(),
      decision: z.enum(["verificada", "rechazada"]),
      note: z.string().trim().max(400).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const rows = await db.select().from(schema.identityVerifications).where(eq(schema.identityVerifications.id, args.identityId)).limit(1);
      const r = rows[0];
      if (!r) throw new Error("Verificación de identidad no encontrada.");
      if (r.status !== "pendiente") throw new Error("Esta identidad ya fue revisada.");
      if (args.decision === "rechazada" && args.note.trim().length < 5) throw new Error("Escribe el motivo del rechazo: el usuario necesita saber qué corregir.");
      await db
        .update(schema.identityVerifications)
        .set({ status: args.decision, reviewNote: args.note.trim(), reviewedBy: args.adminId, reviewedAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.identityVerifications.id, r.id));
      if (args.decision === "verificada") {
        await db.update(schema.profiles).set({ identityVerified: true }).where(eq(schema.profiles.userId, r.userId));
        await notifyUser(ctx, db, r.userId, "verification", "Tu identidad quedó VERIFICADA: ya puedes pagar por SPEI, OXXO y Mercado Pago. Tu documento queda resguardado como evidencia legal antifraude de tus operaciones.", "verification", { kind: "verification", subject: "Tu verificación en KYVA", bodyText: "Tu identidad quedó VERIFICADA: ya puedes pagar por SPEI, OXXO y Mercado Pago. Tu documento queda resguardado como evidencia legal antifraude de tus operaciones." });
      } else {
        await notifyUser(ctx, db, r.userId, "verification", `Tu verificación de identidad fue rechazada: ${args.note.trim()} Corrige el dato o vuelve a subir tu documento en Mi cuenta → Verificación de identidad.`, "verification", { kind: "verification", subject: "Tu verificación en KYVA", bodyText: `Tu verificación de identidad fue rechazada: ${args.note.trim()} Corrige el dato o vuelve a subir tu documento en Mi cuenta → Verificación de identidad.` });
      }
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: "admin",
        action: args.decision === "verificada" ? "identity_verified" : "identity_rejected",
        targetType: "identity_verification",
        targetId: r.id,
        targetName: r.legalName,
        detail: args.decision === "verificada" ? "Identidad verificada: ya puede pagar por SPEI, OXXO y Mercado Pago." : `Identidad rechazada: ${args.note.trim()}`,
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  adminPaymentQueue: defineAction({
    description: "KYVA ADMIN anti-fraud queue: manual payment verifications (SPEI transfers and OXXO cash) awaiting review, each with the receipt image, the operation it pays for and the payer's verified-identity state, so the reviewer can match amount, reference and person before any money settles. Admin accounts only.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({
      items: z.array(
        z.object({
          id: z.number(),
          userId: z.number(),
          userName: z.string(),
          userEmail: z.string(),
          channel: z.string(),
          kind: z.string(),
          contractTitle: z.string(),
          plan: z.string(),
          amountMxn: z.number(),
          reference: z.string(),
          payerName: z.string(),
          transferKey: z.string(),
          proofUrl: z.string(),
          status: z.string(),
          reviewNote: z.string(),
          identityStatus: z.string(),
          identityLegalName: z.string(),
          // Suspension state of the payer and of the payee (the
          // professional on a contract payment): a suspended side
          // blocks approval — the row must stay pending.
          userStatus: z.string(),
          counterpartyStatus: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const rows = await db.select().from(schema.paymentVerifications).where(eq(schema.paymentVerifications.status, "pendiente")).orderBy(desc(schema.paymentVerifications.id)).limit(60);
      const out = [];
      for (const v of rows) {
        const u = (await db.select().from(schema.users).where(eq(schema.users.id, v.userId)).limit(1))[0];
        const idv = await getIdentity(db, v.userId);
        let contractTitle = "";
        let counterpartyStatus = "";
        if (v.contractId) {
          const c = await db.select().from(schema.contracts).where(eq(schema.contracts.id, v.contractId)).limit(1);
          contractTitle = c[0]?.title ?? "";
          if (c[0]) {
            const cp = (await db.select().from(schema.users).where(eq(schema.users.id, c[0].professionalId)).limit(1))[0];
            counterpartyStatus = cp?.status ?? "";
          }
        }
        out.push({
          id: v.id,
          userId: v.userId,
          userName: u?.name ?? "",
          userEmail: u?.email ?? "",
          channel: v.channel,
          kind: v.kind,
          contractTitle,
          plan: v.plan,
          amountMxn: v.amountMxn,
          reference: v.reference,
          payerName: v.payerName,
          transferKey: v.transferKey,
          proofUrl: await blobUrl(ctx, v.proofBlobKey),
          status: v.status,
          reviewNote: v.reviewNote,
          identityStatus: idv?.status ?? "sin_documento",
          identityLegalName: idv?.legalName ?? "",
          userStatus: u?.status ?? "",
          counterpartyStatus,
          createdAt: v.createdAt.toISOString(),
        });
      }
      return { items: out };
    },
  }),

  adminReviewPaymentVerification: defineAction({
    description: "KYVA ADMIN approves or rejects a manual payment verification (SPEI / OXXO). Approval applies the payment's real effects exactly once (contract settlement with the 95/5 split, wallet credit net of the 2% fee, or membership activation); rejection returns an OXXO slip to pending so the payer can resubmit, and records the reason. Either way the payer is notified and the review stays on the audit trail. Admin accounts only.",
    request: z.object({
      adminId: z.number().int().positive(),
      verificationId: z.number().int().positive(),
      decision: z.enum(["verificado", "rechazado"]),
      note: z.string().trim().max(400).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const rows = await db.select().from(schema.paymentVerifications).where(eq(schema.paymentVerifications.id, args.verificationId)).limit(1);
      const v = rows[0];
      if (!v) throw new Error("Verificación de pago no encontrada.");
      if (v.status !== "pendiente") throw new Error("Esta verificación ya fue revisada.");
      if (args.decision === "rechazado" && args.note.trim().length < 5) throw new Error("Escribe el motivo del rechazo: el pagador necesita saber qué corregir.");
      if (args.decision === "verificado") {
        // Applies the effects; throws (leaving the row pending) when
        // the operation can no longer be settled, so the admin sees
        // the exact conflict instead of a silent double-charge.
        await applyPaymentVerification(db, v, ctx);
      } else if (v.channel === "oxxo" && v.mpPaymentId) {
        await db.update(schema.mpPayments).set({ status: "pending", updatedAt: new Date() }).where(and(eq(schema.mpPayments.id, v.mpPaymentId), eq(schema.mpPayments.status, "en_verificacion")));
      }
      await db
        .update(schema.paymentVerifications)
        .set({ status: args.decision, reviewNote: args.note.trim(), reviewedBy: args.adminId, reviewedAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.paymentVerifications.id, v.id));
      // Destination of the notification: the operation the payment
      // belongs to (contract / wallet deposit / membership).
      const vLink = v.kind === "contract" && v.contractId ? `contract:${v.contractId}` : v.kind === "wallet_deposit" ? "wallet" : "membership";
      if (args.decision === "verificado") {
        await notifyUser(ctx, db, v.userId, "payment", `Tu pago por ${v.channel === "oxxo" ? "OXXO" : "SPEI"} de ${moneyFmt(v.amountMxn)} (referencia ${v.reference}) quedó VERIFICADO: el dinero se confirmó y tu operación ya se aplicó. Gracias por pagar con comprobante: así KYVA se mantiene libre de fraude.`, vLink, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Tu pago por ${v.channel === "oxxo" ? "OXXO" : "SPEI"} de ${moneyFmt(v.amountMxn)} (referencia ${v.reference}) quedó VERIFICADO: el dinero se confirmó y tu operación ya se aplicó. Gracias por pagar con comprobante: así KYVA se mantiene libre de fraude.` });
      } else {
        await notifyUser(ctx, db, v.userId, "payment", `Tu pago por ${v.channel === "oxxo" ? "OXXO" : "SPEI"} de ${moneyFmt(v.amountMxn)} (referencia ${v.reference}) NO pudo verificarse: ${args.note.trim()} Revisa tu comprobante y vuelve a enviarlo; tu operación sigue pendiente y no se aplicó ningún cargo.`, vLink, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Tu pago por ${v.channel === "oxxo" ? "OXXO" : "SPEI"} de ${moneyFmt(v.amountMxn)} (referencia ${v.reference}) NO pudo verificarse: ${args.note.trim()} Revisa tu comprobante y vuelve a enviarlo; tu operación sigue pendiente y no se aplicó ningún cargo.` });
      }
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: "admin",
        action: args.decision === "verificado" ? "payment_verified" : "payment_rejected",
        targetType: "payment_verification",
        targetId: v.id,
        targetName: `${v.payerName} · ${v.reference}`,
        detail: args.decision === "verificado" ? `Pago ${v.channel} de ${moneyFmt(v.amountMxn)} verificado y aplicado.` : `Pago ${v.channel} de ${moneyFmt(v.amountMxn)} rechazado: ${args.note.trim()}`,
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  myMpPayments: defineAction({
    description: "Lists the user's Mercado Pago payments (pending OXXO slips with their expiry, confirmed and expired), expiring overdue slips first.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      payments: z.array(
        z.object({
          id: z.number(),
          purpose: z.string(),
          contractId: z.number(),
          contractTitle: z.string(),
          plan: z.string(),
          amountMxn: z.number(),
          mpMethod: z.string(),
          status: z.string(),
          reference: z.string(),
          oxxoTicket: z.string(),
          expiresAt: z.string(),
          confirmedAt: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await expireMpPayments(db);
      const rows = await db
        .select()
        .from(schema.mpPayments)
        .where(eq(schema.mpPayments.userId, args.userId))
        .orderBy(desc(schema.mpPayments.id));
      const out = [];
      for (const p of rows) {
        let contractTitle = "";
        if (p.contractId) {
          const c = await db.select().from(schema.contracts).where(eq(schema.contracts.id, p.contractId)).limit(1);
          contractTitle = c[0]?.title ?? "";
        }
        out.push({
          id: p.id,
          purpose: p.purpose,
          contractId: p.contractId ?? 0,
          contractTitle,
          plan: p.plan,
          amountMxn: p.amountMxn,
          mpMethod: p.mpMethod,
          status: p.status,
          reference: p.reference,
          oxxoTicket: p.oxxoTicket,
          expiresAt: p.expiresAt ? p.expiresAt.toISOString() : "",
          confirmedAt: p.confirmedAt ? p.confirmedAt.toISOString() : "",
          createdAt: p.createdAt.toISOString(),
        });
      }
      return { payments: out };
    },
  }),

  // ---------- Fiscal profile + CFDI invoices ----------

  getFiscalProfile: defineAction({
    description: "Reads the user's own fiscal profile (RFC, razón social, régimen fiscal, código postal, default uso CFDI and CSD certificate state). The CSD key password is never returned.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      profile: z
        .object({
          rfc: z.string(),
          razonSocial: z.string(),
          regimenFiscal: z.string(),
          codigoPostal: z.string(),
          usoCfdiDefault: z.string(),
          complete: z.boolean(),
          csdCerName: z.string(),
          csdKeyName: z.string(),
          csdPasswordSet: z.boolean(),
          hasCsd: z.boolean(),
        })
        .nullable(),
      regimenes: z.array(z.object({ code: z.string(), label: z.string() })),
      usosCfdi: z.array(z.object({ code: z.string(), label: z.string() })),
      pacConfigured: z.boolean(),
      mode: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.fiscalProfiles).where(eq(schema.fiscalProfiles.userId, args.userId)).limit(1);
      const pacName = await getSetting(db, "pac_provider");
      const pacKey = await getSetting(db, "pac_api_key");
      return {
        profile: rows[0] ? fiscalShape(rows[0]) : null,
        regimenes: REGIMENES_FISCALES,
        usosCfdi: USOS_CFDI,
        pacConfigured: pacName !== "" && pacKey !== "",
        mode: MP_PROVIDER.mode,
      };
    },
  }),

  saveFiscalProfile: defineAction({
    description: "Saves the user's fiscal data (RFC validated against the official format, razón social, régimen fiscal, código postal, default uso CFDI) used to receive and to issue CFDI invoices. Only data the user typed is stored — KYVA never invents fiscal data.",
    request: z.object({
      userId: z.number().int().positive(),
      rfc: z.string().trim().max(20),
      razonSocial: z.string().trim().min(3).max(160),
      regimenFiscal: z.string().trim().max(4),
      codigoPostal: z.string().trim().max(6),
      usoCfdiDefault: z.string().trim().max(5),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "fiscal_profile", 10, 60);
      const rfc = normalizeRfc(args.rfc);
      if (!RFC_RE.test(rfc)) throw new Error("El RFC no tiene un formato válido: 3 o 4 letras, 6 dígitos de fecha y 3 caracteres de homoclave (ej. ABCD010101XY1 o ABC010101XY1).");
      if (!REGIMENES_FISCALES.some((r) => r.code === args.regimenFiscal)) throw new Error("Elige un régimen fiscal de la lista del SAT.");
      if (!/^\d{5}$/.test(args.codigoPostal)) throw new Error("El código postal fiscal debe tener 5 dígitos.");
      if (args.usoCfdiDefault !== "" && !USOS_CFDI.some((u) => u.code === args.usoCfdiDefault)) throw new Error("Elige un uso de CFDI de la lista del SAT.");
      const existing = await db.select().from(schema.fiscalProfiles).where(eq(schema.fiscalProfiles.userId, args.userId)).limit(1);
      const values = {
        rfc,
        razonSocial: args.razonSocial,
        regimenFiscal: args.regimenFiscal,
        codigoPostal: args.codigoPostal,
        usoCfdiDefault: args.usoCfdiDefault,
        updatedAt: new Date(),
      };
      if (existing[0]) {
        await db.update(schema.fiscalProfiles).set(values).where(eq(schema.fiscalProfiles.id, existing[0].id));
      } else {
        await db.insert(schema.fiscalProfiles).values({ userId: args.userId, ...values });
      }
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  uploadCsd: defineAction({
    description: "Uploads one CSD certificate file (.cer or .key) for CFDI issuing, stored as an owned blob tied to the user's fiscal profile. The .key password, when provided, is stored write-only and never returned. Files are capped at 64 KB (real CSD files are a few KB).",
    request: z.object({
      userId: z.number().int().positive(),
      kind: z.enum(["cer", "key"]),
      fileName: z.string().trim().min(1).max(120),
      dataBase64: z.string().min(1).max(120000),
      password: z.string().max(120).optional(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "csd_upload", 10, 60);
      const lower = args.fileName.toLowerCase();
      if (args.kind === "cer" && !lower.endsWith(".cer")) throw new Error("El certificado debe ser el archivo .cer que te entregó el SAT.");
      if (args.kind === "key" && !lower.endsWith(".key")) throw new Error("La llave privada debe ser el archivo .key que te entregó el SAT.");
      const bytes = new Uint8Array(Buffer.from(args.dataBase64, "base64"));
      if (bytes.length === 0 || bytes.length > 65536) throw new Error("El archivo no es válido o supera los 64 KB.");
      const key = `csd/${args.userId}/${args.kind}-${Date.now().toString(36)}`;
      await ctx.blobs.put(key, bytes, { contentType: "application/octet-stream" });
      const existing = await db.select().from(schema.fiscalProfiles).where(eq(schema.fiscalProfiles.userId, args.userId)).limit(1);
      const patch =
        args.kind === "cer"
          ? { csdCerBlobKey: key, csdCerName: args.fileName, updatedAt: new Date() }
          : { csdKeyBlobKey: key, csdKeyName: args.fileName, ...(args.password ? { csdKeyPassword: args.password } : {}), updatedAt: new Date() };
      if (existing[0]) {
        await db.update(schema.fiscalProfiles).set(patch).where(eq(schema.fiscalProfiles.id, existing[0].id));
      } else {
        await db.insert(schema.fiscalProfiles).values({ userId: args.userId, ...patch });
      }
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  requestInvoice: defineAction({
    description: "Client requests the CFDI for a paid + completed contract, with their receptor fiscal data (RFC, razón social, régimen fiscal, código postal, uso CFDI). Snapshots the payment's real breakdown (total, KYVA 5% commission, professional 95% net) and notifies the professional, who issues it with their own emisor data.",
    request: z.object({
      userId: z.number().int().positive(),
      contractId: z.number().int().positive(),
      rfc: z.string().trim().max(20),
      razonSocial: z.string().trim().min(3).max(160),
      regimenFiscal: z.string().trim().max(4),
      codigoPostal: z.string().trim().max(6),
      usoCfdi: z.string().trim().max(5),
    }),
    response: z.object({ invoiceId: z.number(), emisorConfigured: z.boolean() }),
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "invoice_request", 10, 60);
      const rows = await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1);
      const c = rows[0];
      if (!c || c.clientId !== args.userId) throw new Error("Contratación no encontrada.");
      if (c.status !== "completed") throw new Error("La factura se solicita cuando la contratación está pagada y completada.");
      const pay = (
        await db
          .select()
          .from(schema.payments)
          .where(and(eq(schema.payments.contractId, c.id), eq(schema.payments.status, "confirmed_test")))
          .limit(1)
      )[0];
      if (!pay) throw new Error("Esta contratación no tiene un pago confirmado que facturar.");
      const rfc = normalizeRfc(args.rfc);
      if (!RFC_RE.test(rfc)) throw new Error("El RFC del receptor no tiene un formato válido.");
      if (!REGIMENES_FISCALES.some((r) => r.code === args.regimenFiscal)) throw new Error("Elige el régimen fiscal del receptor de la lista del SAT.");
      if (!/^\d{5}$/.test(args.codigoPostal)) throw new Error("El código postal del receptor debe tener 5 dígitos.");
      if (!USOS_CFDI.some((u) => u.code === args.usoCfdi)) throw new Error("Elige el uso de CFDI de la lista del SAT.");
      const existing = await db.select().from(schema.invoices).where(eq(schema.invoices.contractId, c.id)).limit(1);
      if (existing[0] && existing[0].status !== "cancelled") throw new Error("Esta contratación ya tiene una factura solicitada o emitida.");
      const eff = pay.commissionMxn > 0 || pay.proNetMxn > 0
        ? { commission: pay.commissionMxn, proNet: pay.proNetMxn }
        : splitServicePayment(pay.amount);
      const values = {
        paymentId: pay.id,
        clientId: c.clientId,
        professionalId: c.professionalId,
        status: "requested" as const,
        receptorRfc: rfc,
        receptorRazonSocial: args.razonSocial,
        receptorRegimen: args.regimenFiscal,
        receptorCp: args.codigoPostal,
        usoCfdi: args.usoCfdi,
        emisorRfc: "",
        emisorRazonSocial: "",
        emisorRegimen: "",
        totalMxn: pay.amount,
        commissionMxn: eff.commission,
        proNetMxn: eff.proNet,
        folio: "",
        cancelReason: "",
        requestedAt: new Date(),
        issuedAt: null,
        cancelledAt: null,
        updatedAt: new Date(),
      };
      let invoiceId: number;
      if (existing[0]) {
        await db.update(schema.invoices).set(values).where(eq(schema.invoices.id, existing[0].id));
        invoiceId = existing[0].id;
      } else {
        const [inv] = await db.insert(schema.invoices).values({ contractId: c.id, ...values }).returning({ id: schema.invoices.id });
        invoiceId = inv!.id;
      }
      const proFiscal = (await db.select().from(schema.fiscalProfiles).where(eq(schema.fiscalProfiles.userId, c.professionalId)).limit(1))[0];
      const emisorConfigured = fiscalComplete(proFiscal);
      await notifyUser(ctx, db, c.professionalId, "invoice", `El cliente de “${c.title}” solicitó su factura (CFDI) por ${moneyFmt(pay.amount)}. Emítela desde Facturación${emisorConfigured ? "" : ": primero configura tus datos fiscales y tu certificado CSD"}.`, `contract:${c.id}`, { kind: "invoice", subject: "Tu factura (CFDI) en KYVA", bodyText: `El cliente de “${c.title}” solicitó su factura (CFDI) por ${moneyFmt(pay.amount)}. Emítela desde Facturación${emisorConfigured ? "" : ": primero configura tus datos fiscales y tu certificado CSD"}.` });
      const admins = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin"));
      for (const a of admins) {
        await notify(db, a.id, "invoice", `Nueva solicitud de factura (CFDI) por ${moneyFmt(pay.amount)} en “${c.title}”. Está en el panel de facturación de KYVA ADMIN.`, "admin");
      }
      const invClient = (await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1))[0];
      await notifyKyvaForm(ctx, db, {
        form: "invoice",
        sourceId: invoiceId,
        subject: `[KYVA] Solicitud de CFDI por ${moneyFmt(pay.amount)} en “${c.title}”`,
        bodyText: [
          "Un cliente solicitó su factura (CFDI) de una contratación completada.",
          "",
          `Contratación: ${c.title} (#${c.id})`,
          `Cliente: ${invClient?.name ?? ""} (${invClient?.email ?? ""})`,
          `Total: ${moneyFmt(pay.amount)} · Comisión KYVA (5%): ${moneyFmt(eff.commission)} · Neto profesional (95%): ${moneyFmt(eff.proNet)}`,
          `RFC receptor: ${rfc} · Razón social: ${args.razonSocial}`,
          `Régimen: ${args.regimenFiscal} · CP: ${args.codigoPostal} · Uso CFDI: ${args.usoCfdi}`,
        ].join("\n"),
        replyTo: invClient?.email,
      });
      ctx.invalidateQueries();
      return { invoiceId, emisorConfigured };
    },
  }),

  myInvoices: defineAction({
    description: "Lists the invoices tied to the user (as requesting client and as issuing professional) plus the completed + paid contracts still eligible for an invoice request.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      invoices: z.array(
        z.object({
          id: z.number(),
          contractId: z.number(),
          contractTitle: z.string(),
          clientName: z.string(),
          professionalName: z.string(),
          status: z.string(),
          receptorRfc: z.string(),
          receptorRazonSocial: z.string(),
          receptorRegimen: z.string(),
          receptorCp: z.string(),
          usoCfdi: z.string(),
          emisorRfc: z.string(),
          emisorRazonSocial: z.string(),
          emisorRegimen: z.string(),
          totalMxn: z.number(),
          commissionMxn: z.number(),
          proNetMxn: z.number(),
          folio: z.string(),
          cancelReason: z.string(),
          requestedAt: z.string(),
          issuedAt: z.string(),
          cancelledAt: z.string(),
          role: z.string(),
        }),
      ),
      eligible: z.array(z.object({ contractId: z.number(), title: z.string(), amount: z.number(), professionalName: z.string() })),
      myFiscalComplete: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.invoices)
        .where(or(eq(schema.invoices.clientId, args.userId), eq(schema.invoices.professionalId, args.userId)))
        .orderBy(desc(schema.invoices.id));
      const invoices = [];
      for (const inv of rows) {
        invoices.push({ ...(await invoiceShape(db, inv)), role: inv.clientId === args.userId ? "client" : "professional" });
      }
      const completed = await db
        .select()
        .from(schema.contracts)
        .where(and(eq(schema.contracts.clientId, args.userId), eq(schema.contracts.status, "completed")));
      const invoicedIds = new Set(rows.filter((i) => i.status !== "cancelled").map((i) => i.contractId));
      const eligible = [];
      for (const c of completed) {
        if (invoicedIds.has(c.id)) continue;
        const pay = (
          await db
            .select({ id: schema.payments.id })
            .from(schema.payments)
            .where(and(eq(schema.payments.contractId, c.id), eq(schema.payments.status, "confirmed_test")))
            .limit(1)
        )[0];
        if (!pay) continue;
        const pro = (await db.select().from(schema.users).where(eq(schema.users.id, c.professionalId)).limit(1))[0];
        eligible.push({ contractId: c.id, title: c.title, amount: c.amount, professionalName: pro?.name ?? "" });
      }
      const mine = (await db.select().from(schema.fiscalProfiles).where(eq(schema.fiscalProfiles.userId, args.userId)).limit(1))[0];
      return { invoices, eligible, myFiscalComplete: fiscalComplete(mine) };
    },
  }),

  issueInvoice: defineAction({
    description: "Issues a requested CFDI: the professional (with their fiscal profile complete) or KYVA ADMIN stamps it with the emisor snapshot and a test folio. Real SAT stamping happens through the connected PAC; until then the folio is a clearly labeled KYVA test folio.",
    request: z.object({
      userId: z.number().int().positive(),
      invoiceId: z.number().int().positive(),
    }),
    response: z.object({ ok: z.literal(true), folio: z.string() }),
    async handler(ctx, args): Promise<{ ok: true; folio: string }> {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      const rows = await db.select().from(schema.invoices).where(eq(schema.invoices.id, args.invoiceId)).limit(1);
      const inv = rows[0];
      if (!inv) throw new Error("Factura no encontrada.");
      const me = (await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1))[0];
      const isAdmin = me?.accountType === "admin";
      if (!isAdmin && inv.professionalId !== args.userId) throw new Error("Solo el profesional que prestó el servicio (o KYVA ADMIN) puede emitir esta factura.");
      if (inv.status !== "requested") throw new Error("Esta factura ya no está en estado solicitado.");
      const emisor = (await db.select().from(schema.fiscalProfiles).where(eq(schema.fiscalProfiles.userId, inv.professionalId)).limit(1))[0];
      if (!fiscalComplete(emisor)) throw new Error("El profesional aún no configura sus datos fiscales completos (RFC, razón social, régimen y código postal): sin ellos no se puede emitir el CFDI.");
      const folio = ref("KYVA-CFDI");
      await db
        .update(schema.invoices)
        .set({
          status: "issued",
          emisorRfc: emisor!.rfc,
          emisorRazonSocial: emisor!.razonSocial,
          emisorRegimen: emisor!.regimenFiscal,
          folio,
          issuedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(schema.invoices.id, inv.id));
      await notifyUser(ctx, db, inv.clientId, "invoice", `Tu factura (CFDI) de la contratación ya fue emitida por ${moneyFmt(inv.totalMxn)} con el folio de prueba ${folio}. Cuando el PAC del emisor esté conectado, el folio fiscal del SAT acompañará al XML y PDF.`, `contract:${inv.contractId}`, { kind: "invoice", subject: "Tu factura (CFDI) en KYVA", bodyText: `Tu factura (CFDI) de la contratación ya fue emitida por ${moneyFmt(inv.totalMxn)} con el folio de prueba ${folio}. Cuando el PAC del emisor esté conectado, el folio fiscal del SAT acompañará al XML y PDF.` });
      ctx.invalidateQueries();
      return { ok: true as const, folio };
    },
  }),

  cancelInvoice: defineAction({
    description: "Cancels an invoice request (client, professional or KYVA ADMIN) or an issued invoice (professional or admin), always with a written reason recorded on the row. In live mode an issued CFDI's cancellation is filed with the SAT through the PAC; in test mode it is a recorded test cancellation.",
    request: z.object({
      userId: z.number().int().positive(),
      invoiceId: z.number().int().positive(),
      reason: z.string().trim().min(3).max(300),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      const rows = await db.select().from(schema.invoices).where(eq(schema.invoices.id, args.invoiceId)).limit(1);
      const inv = rows[0];
      if (!inv) throw new Error("Factura no encontrada.");
      const me = (await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1))[0];
      const isAdmin = me?.accountType === "admin";
      const isParty = inv.clientId === args.userId || inv.professionalId === args.userId;
      if (!isAdmin && !isParty) throw new Error("No tienes acceso a esta factura.");
      if (inv.status === "cancelled") throw new Error("Esta factura ya está cancelada.");
      if (inv.status === "issued" && inv.clientId === args.userId && !isAdmin) {
        throw new Error("Una factura ya emitida solo la cancela el emisor o KYVA ADMIN (ante el SAT, con motivo). Puedes pedirle la cancelación al profesional.");
      }
      await db
        .update(schema.invoices)
        .set({ status: "cancelled", cancelReason: args.reason, cancelledAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.invoices.id, inv.id));
      const otherId = inv.clientId === args.userId ? inv.professionalId : inv.clientId;
      await notifyUser(ctx, db, otherId, "invoice", `La factura de la contratación fue cancelada. Motivo: ${args.reason}`, `contract:${inv.contractId}`, { kind: "invoice", subject: "Tu factura (CFDI) en KYVA", bodyText: `La factura de la contratación fue cancelada. Motivo: ${args.reason}` });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  // ---------- KYVA ADMIN: Mercado Pago + PAC configuration & billing panels ----------

  adminGetMpConfig: defineAction({
    description: "Admin reads the Mercado Pago configuration state: whether the owner's credentials are saved (access token + public key, write-only — never returned), and the rail's test/live mode.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({ configured: z.boolean(), accessTokenSet: z.boolean(), publicKey: z.string(), mode: z.string(), liveCharges: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const token = await getSetting(db, "mp_access_token");
      const pub = await getSetting(db, "mp_public_key");
      return { configured: token !== "" && pub !== "", accessTokenSet: token !== "", publicKey: pub, mode: MP_PROVIDER.mode, liveCharges: MP_PROVIDER.liveCharges };
    },
  }),

  adminSetMpConfig: defineAction({
    description: "Admin saves (or clears, with empty fields) the owner's Mercado Pago credentials. The access token is stored write-only and never returned by any action. Saving credentials does NOT activate real charging: live mode is a separate, express owner activation.",
    request: z.object({
      adminId: z.number().int().positive(),
      accessToken: z.string().trim().max(300),
      publicKey: z.string().trim().max(300),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      await enforceRateLimit(db, `user:${args.adminId}`, "admin_mp_config", 10, 60);
      if (args.accessToken === "" && args.publicKey === "") {
        await setSetting(db, "mp_access_token", "");
        await setSetting(db, "mp_public_key", "");
        ctx.invalidateQueries();
        return { ok: true as const };
      }
      if (args.accessToken.length < 20) throw new Error("El Access Token parece incompleto. Cópialo completo desde Mercado Pago → Tus integraciones → Credenciales.");
      if (!args.publicKey.startsWith("APP_USR-") && !args.publicKey.startsWith("TEST-")) {
        throw new Error("La Public Key no parece de Mercado Pago: empieza con APP_USR- (producción) o TEST- (pruebas).");
      }
      await setSetting(db, "mp_access_token", args.accessToken);
      await setSetting(db, "mp_public_key", args.publicKey);
      await notify(db, args.adminId, "security", "Las credenciales de Mercado Pago quedaron guardadas. El cobro sigue en modo de pruebas hasta que actives expresamente el cobro en vivo.", "admin");
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: "admin",
        action: "settings_changed",
        targetType: "app_setting",
        targetId: 0,
        targetName: "adminSetMpConfig",
        detail: "Configuración de Mercado Pago actualizada desde KYVA ADMIN (las credenciales nunca quedan registradas).",
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  adminGetPacConfig: defineAction({
    description: "Admin reads the CFDI PAC configuration state: provider name, environment and whether an API key is saved (write-only — never returned).",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({ configured: z.boolean(), provider: z.string(), environment: z.string(), apiKeySet: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const provider = await getSetting(db, "pac_provider");
      const key = await getSetting(db, "pac_api_key");
      const environment = await getSetting(db, "pac_environment");
      return { configured: provider !== "" && key !== "", provider, environment: environment || "test", apiKeySet: key !== "" };
    },
  }),

  adminSetPacConfig: defineAction({
    description: "Admin saves (or clears, with empty fields) the PAC (proveedor autorizado de certificación) connection for real CFDI stamping: provider name, API key (write-only) and environment. Until a PAC is connected, invoices are issued with KYVA test folios only.",
    request: z.object({
      adminId: z.number().int().positive(),
      provider: z.string().trim().max(120),
      apiKey: z.string().trim().max(300),
      environment: z.enum(["test", "production"]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      await enforceRateLimit(db, `user:${args.adminId}`, "admin_pac_config", 10, 60);
      if (args.provider === "" && args.apiKey === "") {
        await setSetting(db, "pac_provider", "");
        await setSetting(db, "pac_api_key", "");
        await setSetting(db, "pac_environment", "test");
        ctx.invalidateQueries();
        return { ok: true as const };
      }
      if (args.provider.length < 2) throw new Error("Escribe el nombre del PAC (por ejemplo: Facturama, SW Sapien, Finkok…).");
      if (args.apiKey.length < 8) throw new Error("La clave API del PAC parece incompleta.");
      await setSetting(db, "pac_provider", args.provider);
      await setSetting(db, "pac_api_key", args.apiKey);
      await setSetting(db, "pac_environment", args.environment);
      await notify(db, args.adminId, "security", `El PAC «${args.provider}» quedó configurado (${args.environment === "production" ? "producción" : "pruebas"}). El timbrado real se activa cuando cada emisor tenga su CSD cargado.`, "admin");
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: "admin",
        action: "settings_changed",
        targetType: "app_setting",
        targetId: 0,
        targetName: "adminSetPacConfig",
        detail: "Configuración de PAC (CFDI) actualizada desde KYVA ADMIN.",
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  adminBilling: defineAction({
    description: "KYVA ADMIN billing panel: every CFDI invoice (requested / issued / cancelled) with its 5%/95% breakdown, plus the Mercado Pago OXXO slips that are pending or expired, with totals.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({
      invoices: z.array(
        z.object({
          id: z.number(),
          contractId: z.number(),
          contractTitle: z.string(),
          clientName: z.string(),
          professionalName: z.string(),
          status: z.string(),
          receptorRfc: z.string(),
          receptorRazonSocial: z.string(),
          receptorRegimen: z.string(),
          receptorCp: z.string(),
          usoCfdi: z.string(),
          emisorRfc: z.string(),
          emisorRazonSocial: z.string(),
          emisorRegimen: z.string(),
          totalMxn: z.number(),
          commissionMxn: z.number(),
          proNetMxn: z.number(),
          folio: z.string(),
          cancelReason: z.string(),
          requestedAt: z.string(),
          issuedAt: z.string(),
          cancelledAt: z.string(),
        }),
      ),
      counts: z.object({ requested: z.number(), issued: z.number(), cancelled: z.number() }),
      oxxoPending: z.array(
        z.object({
          id: z.number(),
          payerName: z.string(),
          purpose: z.string(),
          contractTitle: z.string(),
          plan: z.string(),
          amountMxn: z.number(),
          reference: z.string(),
          oxxoTicket: z.string(),
          expiresAt: z.string(),
          createdAt: z.string(),
        }),
      ),
      oxxoExpired: z.array(
        z.object({
          id: z.number(),
          payerName: z.string(),
          purpose: z.string(),
          contractTitle: z.string(),
          plan: z.string(),
          amountMxn: z.number(),
          reference: z.string(),
          oxxoTicket: z.string(),
          expiresAt: z.string(),
          createdAt: z.string(),
        }),
      ),
      oxxoPendingTotal: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      await expireMpPayments(db);
      const invRows = await db.select().from(schema.invoices).orderBy(desc(schema.invoices.id));
      const invoices = [];
      for (const inv of invRows) invoices.push(await invoiceShape(db, inv));
      const mpRows = await db
        .select()
        .from(schema.mpPayments)
        .where(eq(schema.mpPayments.mpMethod, "oxxo"))
        .orderBy(desc(schema.mpPayments.id));
      const toOxxo = async (p: MpRow) => {
        const payer = (await db.select().from(schema.users).where(eq(schema.users.id, p.userId)).limit(1))[0];
        let contractTitle = "";
        if (p.contractId) {
          const c = await db.select().from(schema.contracts).where(eq(schema.contracts.id, p.contractId)).limit(1);
          contractTitle = c[0]?.title ?? "";
        }
        return {
          id: p.id,
          payerName: payer?.name ?? "",
          purpose: p.purpose,
          contractTitle,
          plan: p.plan,
          amountMxn: p.amountMxn,
          reference: p.reference,
          oxxoTicket: p.oxxoTicket,
          expiresAt: p.expiresAt ? p.expiresAt.toISOString() : "",
          createdAt: p.createdAt.toISOString(),
        };
      };
      const pending = mpRows.filter((p) => p.status === "pending");
      const expired = mpRows.filter((p) => p.status === "expired");
      return {
        invoices,
        counts: {
          requested: invRows.filter((i) => i.status === "requested").length,
          issued: invRows.filter((i) => i.status === "issued").length,
          cancelled: invRows.filter((i) => i.status === "cancelled").length,
        },
        oxxoPending: await Promise.all(pending.map(toOxxo)),
        oxxoExpired: await Promise.all(expired.map(toOxxo)),
        oxxoPendingTotal: pending.reduce((a, p) => a + p.amountMxn, 0),
      };
    },
  }),

  // ---------- reviews ----------

  createReview: defineAction({
    description: "Client reviews a completed contract: quality, communication, professionalism and punctuality (1–5), an optional comment and up to 3 photos of the delivered work, shown publicly with the review.",
    request: z.object({
      contractId: z.number().int().positive(),
      clientId: z.number().int().positive(),
      quality: z.number().int().min(1).max(5),
      communication: z.number().int().min(1).max(5),
      professionalism: z.number().int().min(1).max(5),
      punctuality: z.number().int().min(1).max(5),
      comment: z.string().trim().max(1000).default(""),
      // Photos of the result the client received (evidence for future
      // clients, good or bad). Same validated image pipeline as every
      // other upload: JPG/PNG/WebP, magic bytes checked, ≤6 MB each.
      images: z
        .array(z.object({ dataBase64: z.string().min(1), mimeType: z.string().min(1).max(60) }))
        .max(3)
        .default([]),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.clientId);
      await enforceRateLimit(db, `user:${args.clientId}`, "create_review", 10, 60);
      const rows = await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1);
      const c = rows[0];
      if (!c || c.clientId !== args.clientId) throw new Error("Contratación no encontrada.");
      if (c.status !== "completed") throw new Error("Solo puedes calificar contrataciones completadas.");
      const dup = await db.select().from(schema.reviews).where(eq(schema.reviews.contractId, c.id)).limit(1);
      if (dup.length > 0) throw new Error("Ya calificaste esta contratación.");
      const imageKeys: string[] = [];
      for (let i = 0; i < args.images.length; i++) {
        const img = args.images[i]!;
        const bytes = decodeImageUpload(img.dataBase64, img.mimeType);
        const key = unguessableBlobKey("reviews", args.clientId, `photo-${i}`);
        await ctx.blobs.put(key, bytes, { contentType: img.mimeType });
        imageKeys.push(key);
      }
      const [r] = await db
        .insert(schema.reviews)
        .values({
          contractId: c.id,
          clientId: args.clientId,
          professionalId: c.professionalId,
          quality: args.quality,
          communication: args.communication,
          professionalism: args.professionalism,
          punctuality: args.punctuality,
          comment: args.comment,
          imageKeys: imageKeys.length > 0 ? JSON.stringify(imageKeys) : "",
        })
        .returning({ id: schema.reviews.id });
      await notifyUser(ctx, db, c.professionalId, "review", `Recibiste una reseña por “${c.title}”.`, `contract:${c.id}`, { kind: "review", subject: "Nueva reseña en KYVA", bodyText: `Recibiste una reseña por “${c.title}”.` });
      ctx.invalidateQueries();
      return { id: r!.id };
    },
  }),

  respondReview: defineAction({
    description: "Professional replies publicly to a review of their work.",
    request: z.object({
      reviewId: z.number().int().positive(),
      userId: z.number().int().positive(),
      response: z.string().trim().min(2).max(600),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.reviews).where(eq(schema.reviews.id, args.reviewId)).limit(1);
      if (!rows[0] || rows[0].professionalId !== args.userId) throw new Error("Reseña no encontrada.");
      const review = rows[0];
      await assertAccountActive(db, args.userId);
      await db.update(schema.reviews).set({ response: args.response }).where(eq(schema.reviews.id, args.reviewId));
      // The review was silent until now: the author learns the
      // professional answered — in-app + email (best-effort), with the
      // reply itself so they do not have to guess.
      const contract = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, review.contractId)).limit(1))[0];
      await bestEffort("respondReview author notice", () =>
        notifyUser(ctx, db, review.clientId, "review", `El profesional respondió a tu reseña de “${contract?.title ?? "tu contratación"}”.`, `contract:${review.contractId}`, {
          kind: "review_response",
          subject: "El profesional respondió a tu reseña en KYVA",
          bodyText: `El profesional respondió a tu reseña de “${contract?.title ?? "tu contratación"}”.\n\nSu respuesta: “${args.response}”\n\nPuedes verla en KYVA → Mis contrataciones.`,
          subjectEn: "The professional replied to your KYVA review",
          bodyTextEn: `The professional replied to your review of "${contract?.title ?? "your contract"}".\n\nTheir reply: "${args.response}"\n\nYou can see it in KYVA → My contracts.`,
          sourceId: args.reviewId,
        }),
      );
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  myReviews: defineAction({
    description: "Lists reviews received by the professional, for the reputation panel.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      reviews: z.array(
        z.object({
          id: z.number(),
          clientName: z.string(),
          contractTitle: z.string(),
          quality: z.number(),
          communication: z.number(),
          professionalism: z.number(),
          punctuality: z.number(),
          average: z.number(),
          comment: z.string(),
          response: z.string(),
          imageUrls: z.array(z.string()),
          createdAt: z.string(),
        }),
      ),
      rating: z.number().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.reviews).where(eq(schema.reviews.professionalId, args.userId)).orderBy(desc(schema.reviews.id));
      const out = [];
      for (const r of rows) {
        const client = await db.select().from(schema.users).where(eq(schema.users.id, r.clientId)).limit(1);
        const contract = await db.select().from(schema.contracts).where(eq(schema.contracts.id, r.contractId)).limit(1);
        out.push({
          id: r.id,
          clientName: client[0]?.name ?? "",
          contractTitle: contract[0]?.title ?? "",
          quality: r.quality,
          communication: r.communication,
          professionalism: r.professionalism,
          punctuality: r.punctuality,
          average: Math.round(((r.quality + r.communication + r.professionalism + r.punctuality) / 4) * 10) / 10,
          comment: r.comment,
          response: r.response,
          imageUrls: await reviewImageUrls(ctx, r.imageKeys),
          createdAt: r.createdAt.toISOString(),
        });
      }
      const { rating } = await ratingFor(db, args.userId);
      return { reviews: out, rating };
    },
  }),

  // ---------- notifications ----------

  listNotifications: defineAction({
    description: "Lists the user's notification center, newest first.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      notifications: z.array(
        z.object({
          id: z.number(),
          kind: z.string(),
          text: z.string(),
          // Compact route token ("story:12", "professional:5",
          // "chat:3", "explore:"); "" = the notification has no
          // destination.
          link: z.string(),
          read: z.boolean(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.notifications)
        .where(eq(schema.notifications.userId, args.userId))
        .orderBy(desc(schema.notifications.id))
        .limit(60);
      return {
        notifications: rows.map((n) => ({
          id: n.id, kind: n.kind, text: n.text, link: n.link ?? "", read: n.read, createdAt: n.createdAt.toISOString(),
        })),
      };
    },
  }),

  markNotificationsRead: defineAction({
    description: "Marks all of the user's notifications as read.",
    request: z.object({ userId: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db.update(schema.notifications).set({ read: true }).where(eq(schema.notifications.userId, args.userId));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  markNotificationRead: defineAction({
    description: "Marks ONE notification as read (tapping it in the notification center). Only the owner's own row can be marked.",
    request: z.object({
      userId: z.number().int().positive(),
      notificationId: z.number().int().positive(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.notifications)
        .set({ read: true })
        .where(and(eq(schema.notifications.id, args.notificationId), eq(schema.notifications.userId, args.userId)));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  // ---------- Web Push subscriptions (PWA) ----------

  getPushConfig: defineAction({
    description: "Returns the server's VAPID public key the browser needs to create a Web Push subscription (the key pair is generated once and stored server-side).",
    request: z.object({}),
    response: z.object({ publicKey: z.string() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const keys = await getVapidKeys(db);
      return { publicKey: keys.publicKey };
    },
  }),

  subscribePush: defineAction({
    description: "Registers (or refreshes) one device's Web Push subscription for the user, so notifications reach that phone even with KYVA closed.",
    request: z.object({
      userId: z.number().int().positive(),
      endpoint: z.string().url().max(1000),
      p256dh: z.string().min(10).max(200),
      auth: z.string().min(8).max(100),
      userAgent: z.string().max(300).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "subscribe_push", 30, 1440);
      if (!args.endpoint.startsWith("https://")) throw new Error("El endpoint de notificaciones no es válido.");
      const existing = await db.select().from(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.endpoint, args.endpoint)).limit(1);
      if (existing[0]) {
        await db
          .update(schema.pushSubscriptions)
          .set({ userId: args.userId, p256dh: args.p256dh, auth: args.auth, userAgent: args.userAgent })
          .where(eq(schema.pushSubscriptions.id, existing[0].id));
      } else {
        await db.insert(schema.pushSubscriptions).values({
          userId: args.userId,
          endpoint: args.endpoint,
          p256dh: args.p256dh,
          auth: args.auth,
          userAgent: args.userAgent,
        });
      }
      return { ok: true as const };
    },
  }),

  unsubscribePush: defineAction({
    description: "Removes one device's Web Push subscription for the user.",
    request: z.object({
      userId: z.number().int().positive(),
      endpoint: z.string().url().max(1000),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.pushSubscriptions)
        .where(and(eq(schema.pushSubscriptions.endpoint, args.endpoint), eq(schema.pushSubscriptions.userId, args.userId)));
      return { ok: true as const };
    },
  }),

  getPushStatus: defineAction({
    description: "Counts the devices where the user has Web Push notifications active.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({ devices: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.userId, args.userId));
      return { devices: rows.length };
    },
  }),

  sendTestPush: defineAction({
    description: "Sends a real test Web Push to every device the user subscribed, reporting how many push services accepted it.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({ sent: z.number(), devices: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "test_push", 10, 60);
      const rows = await db.select().from(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.userId, args.userId));
      const sent = await sendPushToUser(
        db,
        args.userId,
        "test",
        "Aviso de prueba de KYVA: así te llegarán al momento los mensajes, las propuestas, los pagos y los contratos, aunque no tengas la app abierta.",
      );
      return { sent, devices: rows.length };
    },
  }),

  // ---------- KYVA VERIFIED & reports ----------

  submitVerification: defineAction({
    description: "Submits identity, credentials or documents for KYVA VERIFIED review. A credentials (provider) verification REQUIRES the cédula profesional image attached: without it the submission is automatically rejected, because a verified provider account means a proven professional license.",
    request: z.object({
      userId: z.number().int().positive(),
      kind: z.enum(["identity", "credentials", "documents"]),
      detail: z.string().trim().min(5).max(500),
      cedulaNumber: z.string().trim().max(40).default(""),
      cedulaImage: z
        .object({ dataBase64: z.string().min(100).max(8_000_000), mimeType: z.string().max(40) })
        .optional(),
    }),
    response: z.object({ id: z.number(), status: z.string(), autoRejected: z.boolean() }),
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "submit_verification", 6, 1440);
      let cedulaBlobKey = "";
      if (args.cedulaImage) {
        const bytes = decodeImageUpload(args.cedulaImage.dataBase64, args.cedulaImage.mimeType);
        cedulaBlobKey = unguessableBlobKey("cedulas", args.userId, "cedula");
        await ctx.blobs.put(cedulaBlobKey, bytes, { contentType: args.cedulaImage.mimeType });
      }
      // The KYVA VERIFIED rule for providers: no cédula profesional
      // attached → the credentials verification cannot be granted, so it
      // is rejected automatically instead of waiting in the admin queue.
      const autoRejected = args.kind === "credentials" && cedulaBlobKey === "";
      const reviewNote = autoRejected
        ? "Rechazo automático: no adjuntaste tu cédula profesional. La verificación de credenciales de KYVA exige la cédula; vuelve a enviarla con la imagen de tu cédula adjunta."
        : "";
      const [v] = await db
        .insert(schema.verifications)
        .values({
          userId: args.userId,
          kind: args.kind,
          detail: args.detail,
          cedulaBlobKey,
          cedulaNumber: args.cedulaNumber,
          reviewNote,
          status: autoRejected ? "rejected" : "pending",
        })
        .returning({ id: schema.verifications.id });
      // Notifications are side effects, never the main effect (QA C-1):
      // the verification row above is already persisted — a contended
      // notify must not turn this into a 500 that makes the user retry
      // into a duplicated pending verification.
      if (autoRejected) {
        await bestEffort("submitVerification auto-reject notify", () =>
          notifyUser(ctx, db, args.userId, "verification", "Tu verificación de credenciales fue rechazada automáticamente: no adjuntaste tu cédula profesional. Adjunta la imagen de tu cédula y vuelve a enviarla.", "verification", { kind: "verification", subject: "Tu verificación en KYVA", bodyText: "Tu verificación de credenciales fue rechazada automáticamente: no adjuntaste tu cédula profesional. Adjunta la imagen de tu cédula y vuelve a enviarla." }));
      } else {
        const admins = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin"));
        for (const a of admins) {
          await bestEffort("submitVerification admin notify", () =>
            notify(db, a.id, "verification", `Nueva solicitud de verificación (${args.kind === "credentials" ? "credenciales" : args.kind === "identity" ? "identidad" : "documentos"}) del usuario #${args.userId} en espera de tu revisión.`, "admin"));
        }
      }
      const vUser = (await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1))[0];
      await bestEffort("submitVerification form email", () =>
        notifyKyvaForm(ctx, db, {
          form: "verification",
          sourceId: v!.id,
          subject: `[KYVA] Solicitud de verificación (${args.kind}) de ${vUser?.name ?? `usuario #${args.userId}`}${autoRejected ? " — rechazada automática (sin cédula)" : ""}`,
          bodyText: [
            "Se envió una solicitud de verificación KYVA VERIFIED.",
            "",
            `Usuario: ${vUser?.name ?? ""} (${vUser?.email ?? ""})`,
            `Tipo: ${args.kind}`,
            `Cédula adjunta: ${cedulaBlobKey ? "sí" : "NO"}`,
            `Número de cédula: ${args.cedulaNumber || "—"}`,
            autoRejected ? "Rechazo automático: verificación de credenciales sin cédula profesional adjunta." : "Quedó pendiente de revisión en KYVA ADMIN.",
            "",
            "Detalle:",
            args.detail,
          ].join("\n"),
          replyTo: vUser?.email,
        }));
      ctx.invalidateQueries();
      return { id: v!.id, status: autoRejected ? "rejected" : "pending", autoRejected };
    },
  }),

  myVerifications: defineAction({
    description: "Lists the user's verification submissions and their review status.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      verifications: z.array(
        z.object({
          id: z.number(),
          kind: z.string(),
          detail: z.string(),
          status: z.string(),
          hasCedula: z.boolean(),
          cedulaNumber: z.string(),
          reviewNote: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.verifications).where(eq(schema.verifications.userId, args.userId)).orderBy(desc(schema.verifications.id));
      return {
        verifications: rows.map((v) => ({
          id: v.id, kind: v.kind, detail: v.detail, status: v.status,
          hasCedula: v.cedulaBlobKey !== "", cedulaNumber: v.cedulaNumber, reviewNote: v.reviewNote,
          createdAt: v.createdAt.toISOString(),
        })),
      };
    },
  }),

  reportTarget: defineAction({
    description: "Reports a profile, request or review for KYVA moderation.",
    request: z.object({
      reporterId: z.number().int().positive(),
      targetType: z.enum(["profile", "request", "review", "user"]),
      targetId: z.number().int().positive(),
      reason: z.string().trim().min(5).max(600),
    }),
    response: z.object({ id: z.number() }),
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.reporterId);
      await enforceRateLimit(db, `user:${args.reporterId}`, "report_target", 10, 60);
      const [r] = await db
        .insert(schema.reports)
        .values({ reporterId: args.reporterId, targetType: args.targetType, targetId: args.targetId, reason: args.reason })
        .returning({ id: schema.reports.id });
      const reporter = (await db.select().from(schema.users).where(eq(schema.users.id, args.reporterId)).limit(1))[0];
      await notifyKyvaForm(ctx, db, {
        form: "report",
        sourceId: r!.id,
        subject: `[KYVA] Reporte de moderación: ${args.targetType} #${args.targetId}`,
        bodyText: [
          "Se reportó un contenido o perfil para moderación (KYVA RESOLVE).",
          "",
          `Reportado por: ${reporter?.name ?? ""} (${reporter?.email ?? ""})`,
          `Objetivo: ${args.targetType} #${args.targetId}`,
          "",
          "Motivo:",
          args.reason,
        ].join("\n"),
        replyTo: reporter?.email,
      });
      // The reporter gets their own confirmation — in-app + email
      // (best-effort): the report was received and KYVA will review it.
      await bestEffort("reportTarget reporter confirmation", () =>
        notifyUser(ctx, db, args.reporterId, "report", `Recibimos tu reporte sobre ${args.targetType === "profile" ? "un perfil" : args.targetType === "request" ? "una solicitud" : args.targetType === "review" ? "una reseña" : "una cuenta"}. El equipo de KYVA lo revisará y te avisaremos con la decisión.`, "account", {
          kind: "report_received",
          subject: "Recibimos tu reporte en KYVA",
          bodyText: `Recibimos tu reporte sobre ${args.targetType === "profile" ? "un perfil" : args.targetType === "request" ? "una solicitud" : args.targetType === "review" ? "una reseña" : "una cuenta"}.\n\nMotivo que escribiste: “${args.reason}”\n\nEl equipo de KYVA lo revisará y te avisaremos por aquí y por correo con la decisión. Gracias por ayudarnos a cuidar la plataforma.`,
          subjectEn: "We received your report on KYVA",
          bodyTextEn: `We received your report about a ${args.targetType}.\n\nReason you wrote: "${args.reason}"\n\nThe KYVA team will review it and let you know the decision here and by email. Thank you for helping us keep the platform safe.`,
          sourceId: r!.id,
        }),
      );
      ctx.invalidateQueries();
      return { id: r!.id };
    },
  }),

  proStats: defineAction({
    description: "KYVA INSIGHTS: professional statistics computed only from real rows — profile views, requests received in their category, proposals, conversion, earnings and monthly performance.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      earnings: z.number(),
      contractsTotal: z.number(),
      contractsActive: z.number(),
      contractsCompleted: z.number(),
      proposalsSent: z.number(),
      proposalsAccepted: z.number(),
      rating: z.number().nullable(),
      reviewCount: z.number(),
      profileViews: z.number(),
      requestsReceived: z.number(),
      conversionPct: z.number(),
      monthly: z.array(z.object({ month: z.string(), earnings: z.number(), contracts: z.number() })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const contracts = await db.select().from(schema.contracts).where(eq(schema.contracts.professionalId, args.userId));
      const pays = await db
        .select()
        .from(schema.payments)
        .where(and(eq(schema.payments.counterpartyId, args.userId), eq(schema.payments.kind, "service"), eq(schema.payments.status, "confirmed_test")));
      const props = await db.select().from(schema.proposals).where(eq(schema.proposals.professionalId, args.userId));
      const { rating, reviewCount } = await ratingFor(db, args.userId);
      const profRows = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, args.userId)).limit(1);
      let profileViews = 0;
      let requestsReceived = 0;
      if (profRows[0]) {
        const views = await db.select().from(schema.profileViews).where(eq(schema.profileViews.profileId, profRows[0].id));
        profileViews = views.length;
        const reqs = await db
          .select()
          .from(schema.requests)
          .where(and(eq(schema.requests.category, profRows[0].category), eq(schema.requests.status, "open")));
        const reqClients = await db.select().from(schema.users).where(inArray(schema.users.id, reqs.map((r) => r.clientId)));
        const suspendedReqClients = new Set(reqClients.filter((u) => u.status === "suspended").map((u) => u.id));
        requestsReceived = reqs.filter((r) => r.clientId !== args.userId && !suspendedReqClients.has(r.clientId)).length;
      }
      const accepted = props.filter((p) => p.status === "accepted").length;
      // Monthly performance for the last 6 calendar months, from real payments/contracts.
      const monthly: Array<{ month: string; earnings: number; contracts: number }> = [];
      const now = new Date();
      for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        monthly.push({
          month: key,
          earnings: pays.filter((p) => p.createdAt.toISOString().startsWith(key)).reduce((a, p) => a + p.amount, 0),
          contracts: contracts.filter((c) => c.createdAt.toISOString().startsWith(key)).length,
        });
      }
      return {
        earnings: pays.reduce((a, p) => a + p.amount, 0),
        contractsTotal: contracts.length,
        contractsActive: contracts.filter((c) => ["paid", "in_progress", "delivered"].includes(c.status)).length,
        contractsCompleted: contracts.filter((c) => c.status === "completed").length,
        proposalsSent: props.length,
        proposalsAccepted: accepted,
        rating,
        reviewCount,
        profileViews,
        requestsReceived,
        conversionPct: props.length > 0 ? Math.round((accepted / props.length) * 100) : 0,
        monthly,
      };
    },
  }),

  // ---------- KYVA ADMIN ----------

  adminOverview: defineAction({
    description: "KYVA ADMIN overview: platform metrics, users, pending verifications, open reports, payments and subscriptions. Admin accounts only.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({
      metrics: z.object({
        users: z.number(),
        clients: z.number(),
        professionals: z.number(),
        companies: z.number(),
        activeSubscriptions: z.number(),
        mrr: z.number(),
        requests: z.number(),
        contracts: z.number(),
        paymentsTotal: z.number(),
        commissionRevenue: z.number(),
        subscriptionRevenue: z.number(),
        platformRevenue: z.number(),
        verifiedProfessionals: z.number(),
        openReports: z.number(),
        disputedContracts: z.number(),
        settlementsGuaranteedMxn: z.number(),
        settlementsGuaranteedCount: z.number(),
        settlementsReversedCount: z.number(),
      }),
      security: z.object({
        failedLogins24h: z.number(),
        honeypotHits: z.number(),
        registrations24h: z.number(),
        abuseBlocked24h: z.number(),
        abuseEvents24h: z.number(),
        suspendedBlocked24h: z.number(),
        passwordScheme: z.string(),
        adminPasswordPending: z.boolean(),
      }),
      deployment: z.object({
        publicUrl: z.string(),
        host: z.string(),
        platform: z.string(),
        ssl: z.string(),
        buildCommand: z.string(),
        outputDirectory: z.string(),
        database: z.string(),
        realtime: z.string(),
        paymentProvider: z.string(),
        paymentMode: z.string(),
        liveCharges: z.boolean(),
        commissionRate: z.number(),
      }),
      users: z.array(
        userShape.extend({ profileCategory: z.string() }),
      ),
      verifications: z.array(
        z.object({
          id: z.number(),
          userId: z.number(),
          userName: z.string(),
          kind: z.string(),
          detail: z.string(),
          status: z.string(),
          hasCedula: z.boolean(),
          cedulaNumber: z.string(),
          reviewNote: z.string(),
          createdAt: z.string(),
        }),
      ),
      professionals: z.array(
        z.object({
          profileId: z.number(),
          userId: z.number(),
          name: z.string(),
          businessName: z.string(),
          category: z.string(),
          avatarUrl: z.string(),
          isVip: z.boolean(),
          credentialsReviewed: z.boolean(),
          identityVerified: z.boolean(),
        }),
      ),
      reports: z.array(
        z.object({
          id: z.number(),
          reporterName: z.string(),
          targetType: z.string(),
          targetId: z.number(),
          reason: z.string(),
          status: z.string(),
          createdAt: z.string(),
        }),
      ),
      payments: z.array(
        z.object({
          id: z.number(),
          kind: z.string(),
          amount: z.number(),
          commissionMxn: z.number(),
          proNetMxn: z.number(),
          status: z.string(),
          reference: z.string(),
          userName: z.string(),
          createdAt: z.string(),
        }),
      ),
      disputes: z.array(
        z.object({
          id: z.number(),
          contractId: z.number(),
          contractTitle: z.string(),
          reporterName: z.string(),
          reason: z.string(),
          evidence: z.string(),
          status: z.string(),
          resolution: z.string(),
          createdAt: z.string(),
        }),
      ),
      // Settlement ledger: every guaranteed 95% payout owed to a
      // professional, with its folio — KYVA ADMIN supervises that the
      // money is registered to reach each provider.
      payouts: z.array(
        z.object({
          id: z.number(),
          reference: z.string(),
          professionalName: z.string(),
          contractTitle: z.string(),
          grossMxn: z.number(),
          commissionMxn: z.number(),
          netMxn: z.number(),
          status: z.string(),
          createdAt: z.string(),
        }),
      ),
      // Refund queue: contracts in refund_requested with the exact
      // payment that would be reversed, so KYVA ADMIN decides with the
      // full split in front of them (client refund / commission /
      // professional net).
      refundRequests: z.array(
        z.object({
          contractId: z.number(),
          title: z.string(),
          clientName: z.string(),
          professionalName: z.string(),
          amount: z.number(),
          refundableAmount: z.number(),
          referralDiscountMxn: z.number(),
          commissionMxn: z.number(),
          proNetMxn: z.number(),
          paymentReference: z.string(),
          fromStatus: z.string(),
          requestedAt: z.string(),
          reason: z.string(),
          evidence: z.string(),
          status: z.string(),
          decisionNote: z.string(),
          decidedByName: z.string(),
          decidedAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const allUsers = await db.select().from(schema.users).orderBy(desc(schema.users.id));
      const allProfiles = await db.select().from(schema.profiles);
      const subs = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.status, "active"));
      const allRequests = await db.select().from(schema.requests);
      const allContracts = await db.select().from(schema.contracts);
      const allPayments = await db.select().from(schema.payments).orderBy(desc(schema.payments.id));
      const allPayouts = await db.select().from(schema.payouts).orderBy(desc(schema.payouts.id));
      const verRows = await db.select().from(schema.verifications).orderBy(desc(schema.verifications.id));
      const repRows = await db.select().from(schema.reports).orderBy(desc(schema.reports.id));
      const dispRows = await db.select().from(schema.disputes).orderBy(desc(schema.disputes.id));
      const refundRows = await db.select().from(schema.refundRequests).orderBy(desc(schema.refundRequests.id));
      const nameOf = (id: number) => allUsers.find((u) => u.id === id)?.name ?? "";
      return {
        metrics: {
          users: allUsers.length,
          clients: allUsers.filter((u) => u.accountType === "client").length,
          professionals: allUsers.filter((u) => u.accountType === "professional").length,
          companies: allUsers.filter((u) => u.accountType === "company").length,
          activeSubscriptions: subs.length,
          mrr: subs.reduce((a, s) => a + s.priceMxn, 0),
          // Requests from suspended clients never count in the
          // admin totals: suspended = invisible, everywhere.
          requests: allRequests.filter((r) => !allUsers.some((u) => u.id === r.clientId && u.status === "suspended")).length,
          contracts: allContracts.length,
          paymentsTotal: allPayments.filter((p) => p.status === "confirmed_test").reduce((a, p) => a + p.amount, 0),
          // KYVA's own revenue (Stripe Connect model): 5% commission on
          // service contracts + 100% of subscription payments. Pre-split
          // service payments derive their 5% from the amount.
          commissionRevenue: allPayments
            .filter((p) => p.status === "confirmed_test" && p.kind === "service")
            .reduce((a, p) => a + (p.commissionMxn > 0 ? p.commissionMxn : Math.round(p.amount * PAYMENT_PROVIDER.commissionRate)), 0),
          subscriptionRevenue: allPayments
            .filter((p) => p.status === "confirmed_test" && p.kind === "subscription")
            .reduce((a, p) => a + p.amount, 0),
          platformRevenue: allPayments
            .filter((p) => p.status === "confirmed_test")
            .reduce((a, p) => a + (p.kind === "subscription" ? p.amount : p.commissionMxn > 0 ? p.commissionMxn : Math.round(p.amount * PAYMENT_PROVIDER.commissionRate)), 0),
          verifiedProfessionals: allProfiles.filter((p) => p.identityVerified).length,
          openReports: repRows.filter((r) => r.status === "open").length,
          disputedContracts: allContracts.filter((c) => c.status === "disputed").length,
          settlementsGuaranteedMxn: allPayouts.filter((po) => po.status === "guaranteed").reduce((a, po) => a + po.netMxn, 0),
          settlementsGuaranteedCount: allPayouts.filter((po) => po.status === "guaranteed").length,
          settlementsReversedCount: allPayouts.filter((po) => po.status === "reversed").length,
        },
        security: await (async () => {
          const dayAgo = new Date(Date.now() - 24 * 60 * 60_000);
          const secRows = await db.select().from(schema.securityEvents);
          const abuseRows = await db.select().from(schema.abuseEvents);
          return {
            failedLogins24h: secRows.filter((e) => e.kind === "login_fail" && e.createdAt >= dayAgo).length,
            honeypotHits: secRows.filter((e) => e.kind === "honeypot").length,
            registrations24h: secRows.filter((e) => e.kind === "register" && e.createdAt >= dayAgo).length,
            abuseBlocked24h: abuseRows.filter((e) => e.blocked && e.createdAt >= dayAgo).length,
            abuseEvents24h: abuseRows.filter((e) => e.createdAt >= dayAgo).length,
            suspendedBlocked24h: abuseRows.filter((e) => e.kind === "suspended_write" && e.blocked && e.createdAt >= dayAgo).length,
            passwordScheme: "PBKDF2-HMAC-SHA-256 · 210 000 iteraciones · sal aleatoria por usuario (v3)",
            adminPasswordPending: allUsers.some((x) => x.accountType === "admin" && x.mustChangePassword),
          };
        })(),
        deployment: {
          publicUrl: DEPLOYMENT.publicUrl,
          host: DEPLOYMENT.host,
          platform: DEPLOYMENT.platform,
          ssl: DEPLOYMENT.ssl,
          buildCommand: DEPLOYMENT.buildCommand,
          outputDirectory: DEPLOYMENT.outputDirectory,
          database: DEPLOYMENT.database,
          realtime: DEPLOYMENT.realtime,
          paymentProvider: PAYMENT_PROVIDER.name,
          paymentMode: PAYMENT_PROVIDER.mode,
          liveCharges: PAYMENT_PROVIDER.liveCharges,
          commissionRate: PAYMENT_PROVIDER.commissionRate,
        },
        users: await Promise.all(allUsers.map(async (u) => ({
          ...toUser(u, await blobUrl(ctx, u.avatarBlobKey)),
          profileCategory: allProfiles.find((p) => p.userId === u.id)?.category ?? "",
        }))),
        verifications: verRows.map((v) => ({
          id: v.id, userId: v.userId, userName: nameOf(v.userId), kind: v.kind, detail: v.detail,
          status: v.status, hasCedula: v.cedulaBlobKey !== "", cedulaNumber: v.cedulaNumber,
          reviewNote: v.reviewNote, createdAt: v.createdAt.toISOString(),
        })),
        professionals: await Promise.all(allProfiles.map(async (p) => ({
          profileId: p.id,
          userId: p.userId,
          name: nameOf(p.userId),
          businessName: p.businessName,
          category: p.category,
          avatarUrl: await blobUrl(ctx, allUsers.find((u) => u.id === p.userId)?.avatarBlobKey ?? ""),
          isVip: p.isVip,
          credentialsReviewed: p.credentialsReviewed,
          identityVerified: p.identityVerified,
        }))),
        reports: repRows.map((r) => ({
          id: r.id, reporterName: nameOf(r.reporterId), targetType: r.targetType, targetId: r.targetId,
          reason: r.reason, status: r.status, createdAt: r.createdAt.toISOString(),
        })),
        payments: allPayments.slice(0, 30).map((p) => ({
          id: p.id, kind: p.kind, amount: p.amount,
          commissionMxn: p.kind === "subscription" ? p.amount : p.commissionMxn > 0 ? p.commissionMxn : Math.round(p.amount * PAYMENT_PROVIDER.commissionRate),
          proNetMxn: p.kind === "subscription" ? 0 : p.proNetMxn > 0 ? p.proNetMxn : p.amount - Math.round(p.amount * PAYMENT_PROVIDER.commissionRate),
          status: p.status, reference: p.reference,
          userName: nameOf(p.userId), createdAt: p.createdAt.toISOString(),
        })),
        payouts: allPayouts.slice(0, 30).map((po) => ({
          id: po.id, reference: po.reference,
          professionalName: nameOf(po.professionalId),
          contractTitle: allContracts.find((c) => c.id === po.contractId)?.title ?? "",
          grossMxn: po.grossMxn, commissionMxn: po.commissionMxn, netMxn: po.netMxn,
          status: po.status, createdAt: po.createdAt.toISOString(),
        })),
        disputes: dispRows.map((d) => ({
          id: d.id,
          contractId: d.contractId,
          contractTitle: allContracts.find((c) => c.id === d.contractId)?.title ?? "",
          reporterName: nameOf(d.reporterId),
          reason: d.reason,
          evidence: d.evidence,
          status: d.status,
          resolution: d.resolution,
          createdAt: d.createdAt.toISOString(),
        })),
        refundRequests: allContracts
          .filter((c) => c.status === "refund_requested")
          .map((c) => {
            const pay = allPayments.find((p) => p.contractId === c.id && p.kind === "service" && p.status === "confirmed_test");
            const eff = pay
              ? pay.commissionMxn > 0 || pay.proNetMxn > 0
                ? { commission: pay.commissionMxn, proNet: pay.proNetMxn }
                : splitServicePayment(pay.amount)
              : splitServicePayment(c.amount);
            // The latest request row for this contract carries the
            // reason, evidence and decision state Dilan sees.
            const req = refundRows.filter((r) => r.contractId === c.id).sort((a, b) => b.id - a.id)[0];
            return {
              contractId: c.id,
              title: c.title,
              clientName: nameOf(c.clientId),
              professionalName: nameOf(c.professionalId),
              amount: pay?.amount ?? c.amount,
              refundableAmount: pay ? refundableAmount(pay) : c.amount,
              referralDiscountMxn: pay?.referralDiscountMxn ?? 0,
              commissionMxn: eff.commission,
              proNetMxn: eff.proNet,
              paymentReference: pay?.reference ?? "",
              fromStatus: c.refundFromStatus,
              requestedAt: req?.createdAt.toISOString() ?? c.updatedAt.toISOString(),
              reason: req?.reason ?? "",
              evidence: req?.evidence ?? "",
              status: req?.status ?? "pending",
              decisionNote: req?.decisionNote ?? "",
              decidedByName: req?.decidedBy ? nameOf(req.decidedBy) : "",
              decidedAt: req?.decidedAt ? req.decidedAt.toISOString() : "",
            };
          }),
      };
    },
  }),

  adminDiagnostics: defineAction({
    description: "KYVA ADMIN diagnostics: live table counts, the catalog checklist (each expected professional's account/profile/services), the actual-schema checklist (tables and columns the code needs) and the recorded seed health (last success, last error). Admin accounts only.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({
      counts: z.object({
        users: z.number(),
        profiles: z.number(),
        categories: z.number(),
        services: z.number(),
        openRequests: z.number(),
        totalRequests: z.number(),
        contracts: z.number(),
        activeSubscriptions: z.number(),
      }),
      catalog: z.array(
        z.object({
          name: z.string(),
          email: z.string(),
          userExists: z.boolean(),
          profileExists: z.boolean(),
          serviceCount: z.number(),
        }),
      ),
      missingCatalogProfiles: z.number(),
      schema: z.object({
        available: z.boolean(),
        missingTables: z.array(z.string()),
        missingColumns: z.array(z.string()),
      }),
      seed: z.object({
        lastOkAt: z.string(),
        lastError: z.string(),
        lastErrorAt: z.string(),
        lastCounts: z.string(),
      }),
      moderation: z.object({
        inferenceConfigured: z.boolean(),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const [allUsers, allProfiles, allCats, allServices, allRequests, allContracts, activeSubs] = await Promise.all([
        db.select().from(schema.users),
        db.select().from(schema.profiles),
        db.select().from(schema.categories),
        db.select().from(schema.services),
        db.select().from(schema.requests),
        db.select().from(schema.contracts),
        db.select().from(schema.subscriptions).where(eq(schema.subscriptions.status, "active")),
      ]);
      const catalog = CATALOG_EXPECTED.map((e) => {
        const user = allUsers.find((u) => u.email === e.email);
        const profile = user ? allProfiles.find((p) => p.userId === user.id) : undefined;
        return {
          name: e.name,
          email: e.email,
          userExists: !!user,
          profileExists: !!profile,
          serviceCount: profile ? allServices.filter((s) => s.profileId === profile.id).length : 0,
        };
      });
      // Actual-schema checklist: reads sqlite_master / PRAGMA directly,
      // because the whole point is to catch a schema that diverges
      // from what the migration record claims. Best-effort: if raw
      // introspection is unavailable in this runtime, the panel says
      // so instead of guessing.
      const schemaCheck: { available: boolean; missingTables: string[]; missingColumns: string[] } = {
        available: false,
        missingTables: [],
        missingColumns: [],
      };
      try {
        const master = await rawAll(db, "SELECT name FROM sqlite_master WHERE type = 'table'");
        const tables = new Set(master.map((r) => String(r.name)));
        schemaCheck.missingTables = SCHEMA_TABLES.filter((t) => !tables.has(t));
        const tablesToCheck = [...new Set(SCHEMA_COLUMNS.map(([t]) => t))].filter((t) => tables.has(t));
        for (const t of tablesToCheck) {
          const cols = await rawAll(db, `PRAGMA table_info(${t})`);
          const names = new Set(cols.map((r) => String(r.name)));
          for (const [ct, cc] of SCHEMA_COLUMNS) {
            if (ct === t && !names.has(cc)) schemaCheck.missingColumns.push(`${ct}.${cc}`);
          }
        }
        schemaCheck.available = true;
      } catch {
        schemaCheck.available = false;
      }
      return {
        counts: {
          users: allUsers.length,
          profiles: allProfiles.length,
          categories: allCats.length,
          services: allServices.length,
          openRequests: allRequests.filter((r) => r.status === "open" && !allUsers.some((u) => u.id === r.clientId && u.status === "suspended")).length,
          totalRequests: allRequests.filter((r) => !allUsers.some((u) => u.id === r.clientId && u.status === "suspended")).length,
          contracts: allContracts.length,
          activeSubscriptions: activeSubs.length,
        },
        catalog,
        missingCatalogProfiles: catalog.filter((c) => !c.profileExists).length,
        schema: schemaCheck,
        seed: {
          lastOkAt: await getSetting(db, "seed_last_ok_at"),
          lastError: await getSetting(db, "seed_last_error"),
          lastErrorAt: await getSetting(db, "seed_last_error_at"),
          lastCounts: await getSetting(db, "seed_last_counts"),
        },
        moderation: {
          // Presence only — the key value never leaves the server.
          // When false, /admin warns that story moderation runs
          // fail-closed (doubtful cases wait in the review queue).
          inferenceConfigured: Boolean(process.env.OPENAI_API_KEY ?? process.env.AI_API_KEY),
        },
      };
    },
  }),

  adminReviewVerification: defineAction({
    description: "Admin approves or rejects a KYVA VERIFIED submission; approval updates the profile badges.",
    request: z.object({
      adminId: z.number().int().positive(),
      verificationId: z.number().int().positive(),
      decision: z.enum(["approved", "rejected"]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const rows = await db.select().from(schema.verifications).where(eq(schema.verifications.id, args.verificationId)).limit(1);
      const v = rows[0];
      if (!v) throw new Error("Verificación no encontrada.");
      // Hard rule, enforced server-side no matter what the panel sends:
      // a credentials verification can NEVER be approved without the
      // provider's cédula profesional attached.
      const missingCedula = v.kind === "credentials" && v.cedulaBlobKey === "";
      // QA C-2: an approval without cédula used to be silently
      // converted into a rejection AND returned {ok:true} — the panel
      // believed it had approved. The rejection is still recorded
      // (status + reason), but the call now FAILS loudly so no caller
      // can mistake it for an approval.
      if (args.decision === "approved" && missingCedula) {
        const note = "Rechazada: no se puede aprobar una verificación de credenciales sin la cédula profesional adjunta.";
        await db.update(schema.verifications).set({ status: "rejected", reviewNote: note }).where(eq(schema.verifications.id, v.id));
        await bestEffort("adminReviewVerification rejection notify", () =>
          notifyUser(ctx, db, v.userId, "verification", "Tu verificación de credenciales fue rechazada: falta tu cédula profesional. Adjunta la imagen de tu cédula y vuelve a enviarla.", "verification", { kind: "verification", subject: "Tu verificación en KYVA", bodyText: "Tu verificación de credenciales fue rechazada: falta tu cédula profesional. Adjunta la imagen de tu cédula y vuelve a enviarla." }));
        const vUser0 = (await db.select().from(schema.users).where(eq(schema.users.id, v.userId)).limit(1))[0];
        await logAdminAction(db, {
          actorId: admin[0].id,
          actorName: admin[0].name,
          actorRole: "admin",
          action: "verification_rejected",
          targetType: "verification",
          targetId: v.id,
          targetName: vUser0?.name ?? `usuario #${v.userId}`,
          detail: `Verificación ${v.kind} (sin cédula: la aprobación se convirtió en rechazo).`,
        });
        ctx.invalidateQueries();
        throw new Error("No se puede aprobar una verificación de credenciales sin la cédula profesional adjunta. La solicitud quedó registrada como rechazada.");
      }
      const decision = args.decision;
      const reviewNote = v.reviewNote;
      await db.update(schema.verifications).set({ status: decision, reviewNote }).where(eq(schema.verifications.id, v.id));
      if (decision === "approved") {
        if (v.kind === "identity") {
          await db.update(schema.profiles).set({ identityVerified: true }).where(eq(schema.profiles.userId, v.userId));
        } else {
          await db.update(schema.profiles).set({ credentialsReviewed: true }).where(eq(schema.profiles.userId, v.userId));
        }
      }
      await bestEffort("adminReviewVerification notify", () =>
        notifyUser(ctx, db, v.userId, "verification", decision === "approved" ? "Tu verificación fue aprobada. Tu insignia ya aparece en tu perfil." : missingCedula ? "Tu verificación de credenciales fue rechazada: falta tu cédula profesional. Adjunta la imagen de tu cédula y vuelve a enviarla." : "Tu verificación fue rechazada. Revisa el detalle y vuelve a enviarla.", "verification", { kind: "verification", subject: "Tu verificación en KYVA", bodyText: decision === "approved" ? "Tu verificación fue aprobada. Tu insignia ya aparece en tu perfil." : missingCedula ? "Tu verificación de credenciales fue rechazada: falta tu cédula profesional. Adjunta la imagen de tu cédula y vuelve a enviarla." : "Tu verificación fue rechazada. Revisa el detalle y vuelve a enviarla." }));
      const vUser = (await db.select().from(schema.users).where(eq(schema.users.id, v.userId)).limit(1))[0];
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: "admin",
        action: decision === "approved" ? "verification_approved" : "verification_rejected",
        targetType: "verification",
        targetId: v.id,
        targetName: vUser?.name ?? `usuario #${v.userId}`,
        detail: `Verificación ${v.kind}.`,
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  adminSetVip: defineAction({
    description: "Admin grants or revokes KYVA VIP on a professional profile. VIP is a provider distinction managed only from KYVA ADMIN.",
    request: z.object({
      adminId: z.number().int().positive(),
      profileId: z.number().int().positive(),
      vip: z.boolean(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const rows = await db.select().from(schema.profiles).where(eq(schema.profiles.id, args.profileId)).limit(1);
      const prof = rows[0];
      if (!prof) throw new Error("Perfil profesional no encontrado.");
      await db.update(schema.profiles).set({ isVip: args.vip }).where(eq(schema.profiles.id, prof.id));
      await notifyUser(ctx, db, prof.userId, "verification", args.vip ? "KYVA ADMIN te otorgó la distinción KYVA VIP. Ya aparece en tu perfil y en tus tarjetas del marketplace." : "Tu distinción KYVA VIP fue retirada por KYVA ADMIN.", "verification", { kind: "verification", subject: "Tu verificación en KYVA", bodyText: args.vip ? "KYVA ADMIN te otorgó la distinción KYVA VIP. Ya aparece en tu perfil y en tus tarjetas del marketplace." : "Tu distinción KYVA VIP fue retirada por KYVA ADMIN." });
      const vipOwner = (await db.select().from(schema.users).where(eq(schema.users.id, prof.userId)).limit(1))[0];
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: "admin",
        action: args.vip ? "vip_granted" : "vip_revoked",
        targetType: "profile",
        targetId: prof.id,
        targetName: vipOwner?.name ?? prof.businessName ?? `perfil #${prof.id}`,
        detail: args.vip ? "Distinción KYVA VIP otorgada." : "Distinción KYVA VIP retirada.",
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  adminSetUserStatus: defineAction({
    description: "Admin suspends or reactivates a user account. Suspending starts the 30-day appeal clock (reason + deadline are recorded and shown to the user); reactivating clears them and releases any held cancellation-fee shares.",
    request: z.object({
      adminId: z.number().int().positive(),
      userId: z.number().int().positive(),
      status: z.enum(["active", "suspended"]),
      // Why the account is suspended (shown to the user on their
      // appeal screen). Optional when reactivating.
      reason: z.string().trim().max(300).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      // Admin accounts are UNTOUCHABLE from the normal admin panel —
      // in any way: no suspending, no reactivating, nothing. Only the
      // super admin (CEO) manages admin accounts, exclusively from
      // /ddadmin. This also makes it impossible for a normal admin to
      // suspend or otherwise lock out the super admin.
      const target = await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1);
      if (!target[0]) throw new Error("Usuario no encontrado.");
      if (target[0].status === "deleted") {
        throw new Error("Esta cuenta fue eliminada de forma permanente y no se puede reactivar.");
      }
      if (target[0].accountType === "admin") {
        throw new Error("Las cuentas de administración solo las gestiona el súper admin (CEO) desde /ddadmin.");
      }
      if (args.status === "suspended") {
        // Suspending STARTS the 30-day appeal clock: reason + deadline
        // are recorded now and shown to the user. Nothing is deleted —
        // everything is only hidden/inactive by status gating.
        const now = new Date();
        const deadline = new Date(now.getTime() + APPEAL_WINDOW_MS);
        await db
          .update(schema.users)
          .set({ status: "suspended", suspendedAt: now, suspensionReason: args.reason.trim(), appealDeadlineAt: deadline })
          .where(eq(schema.users.id, args.userId));
        // Deliberately NO revokeSessions here: the user's live sessions
        // become RESTRICTED (appeal actions only — see the authorize
        // whitelist), so they can still reach their suspension screen
        // and file their appeal, and every other call answers with the
        // specific suspended message instead of a generic sign-in error.
      } else {
        // Reactivation restores access IMMEDIATELY: getSession and the
        // write guard read `status` on every call, so flipping the row
        // back to "active" is all it takes — the account can sign in and
        // use the platform again on its very next request. Held
        // cancellation-fee shares ($80) are released to them now.
        await db
          .update(schema.users)
          .set({ status: "active", suspendedAt: null, suspensionReason: "", appealDeadlineAt: null })
          .where(eq(schema.users.id, args.userId));
        const released = await releaseHeldCancelFees(db, args.userId);
        if (released > 0) {
          await notifyUser(ctx, db, args.userId, "payment", `Tu cuenta fue reactivada y se te acreditaron ${moneyFmt(released)} en tu KYVA WALLET: eran tarifas de cancelación retenidas mientras tu cuenta estaba suspendida.`, "wallet", { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Tu cuenta fue reactivada y se te acreditaron ${moneyFmt(released)} en tu KYVA WALLET: eran tarifas de cancelación retenidas mientras tu cuenta estaba suspendida.` });
        }
        // A pending suspension appeal is closed as approved: the admin
        // reactivated the account directly, which IS the appeal outcome.
        const pendingAppeals = await db
          .select()
          .from(schema.suspensionAppeals)
          .where(and(eq(schema.suspensionAppeals.userId, args.userId), eq(schema.suspensionAppeals.kind, "suspension"), eq(schema.suspensionAppeals.status, "pending")));
        for (const a of pendingAppeals) {
          await db
            .update(schema.suspensionAppeals)
            .set({ status: "approved", decidedBy: args.adminId, decidedAt: new Date(), decisionNote: "Cuenta reactivada directamente por KYVA ADMIN." })
            .where(eq(schema.suspensionAppeals.id, a.id));
        }
      }
      // The user is notified either way so the change is never silent.
      // Kind "suspension" is the ONE notification kind whose push is
      // delivered to a suspended account (see notify()).
      await notifyUser(ctx, db, args.userId, "suspension", args.status === "active"
        ? "Tu cuenta fue reactivada por KYVA ADMIN: ya puedes iniciar sesión y usar la plataforma de nuevo con normalidad."
        : `Tu cuenta fue suspendida por KYVA ADMIN${args.reason.trim() ? `: ${args.reason.trim()}` : ""}. Tienes 30 días para apelar desde tu cuenta: si tu apelación sale a tu favor, tus chats y todo lo que tenías se restablecerán como los dejaste; si no apelas en 30 días o tu apelación no procede, tu cuenta se eliminará de forma permanente y quedarás vetado de por vida.`, "account", { kind: "suspension", subject: "Tu cuenta KYVA", bodyText: args.status === "active"
        ? "Tu cuenta fue reactivada por KYVA ADMIN: ya puedes iniciar sesión y usar la plataforma de nuevo con normalidad."
        : `Tu cuenta fue suspendida por KYVA ADMIN${args.reason.trim() ? `: ${args.reason.trim()}` : ""}. Tienes 30 días para apelar desde tu cuenta: si tu apelación sale a tu favor, tus chats y todo lo que tenías se restablecerán como los dejaste; si no apelas en 30 días o tu apelación no procede, tu cuenta se eliminará de forma permanente y quedarás vetado de por vida.` });
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: admin[0].isSuperAdmin ? "super_admin" : "admin",
        action: args.status === "active" ? "user_reactivated" : "user_suspended",
        targetType: "user",
        targetId: args.userId,
        targetName: target[0].name,
        detail: args.status === "active" ? "Cuenta reactivada: acceso restaurado de inmediato." : `Cuenta suspendida.${args.reason.trim() ? ` Motivo: ${args.reason.trim()}` : ""} Plazo de apelación: 30 días.`,
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  // ---------- Suspension appeals (30-day rule) + ban appeals ----------
  // The suspended user appeals from their restricted session; a
  // lifetime-banned person appeals from the PUBLIC form (no session,
  // CAPTCHA + anti-spam, see submitBanAppeal). Both kinds land in the
  // SAME queue, which KYVA ADMIN and the súper admin both see and
  // resolve — every decision is logged with WHO took it.

  getSuspensionStatus: defineAction({
    description: "Suspension status for the (restricted) suspended session: reason, 30-day deadline, what happens if they do not appeal, and whether they already have a pending appeal. Only callable with the suspended user's own restricted session.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      status: z.string(),
      suspendedAt: z.string(),
      suspensionReason: z.string(),
      appealDeadlineAt: z.string(),
      hasPendingAppeal: z.boolean(),
      appealStatus: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const u = (await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1))[0];
      if (!u) throw new Error("La cuenta ya no existe. Inicia sesión de nuevo.");
      const pending = await db
        .select()
        .from(schema.suspensionAppeals)
        .where(and(eq(schema.suspensionAppeals.userId, args.userId), eq(schema.suspensionAppeals.kind, "suspension")))
        .orderBy(desc(schema.suspensionAppeals.id))
        .limit(1);
      return {
        status: u.status,
        suspendedAt: u.suspendedAt ? u.suspendedAt.toISOString() : "",
        suspensionReason: u.suspensionReason,
        appealDeadlineAt: u.appealDeadlineAt ? u.appealDeadlineAt.toISOString() : "",
        hasPendingAppeal: pending[0]?.status === "pending",
        appealStatus: pending[0]?.status ?? "",
      };
    },
  }),

  submitAppeal: defineAction({
    description: "Files the suspended user's ONE appeal (their version + up to 3 evidence images, same JPG/PNG/WebP magic-byte validation as the rest of the platform, stored under unguessable 128-bit blob keys). A second appeal while one is pending is rejected.",
    request: z.object({
      userId: z.number().int().positive(),
      appealText: z.string().trim().min(10).max(3000),
      evidence: z.array(z.object({
        dataBase64: z.string().min(100).max(8_000_000),
        mimeType: z.string().max(40),
      })).max(3).default([]),
    }),
    response: z.object({ appealId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const u = (await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1))[0];
      if (!u) throw new Error("La cuenta ya no existe. Inicia sesión de nuevo.");
      if (u.status !== "suspended") throw new Error("Tu cuenta no está suspendida: no hay nada que apelar.");
      if (u.appealDeadlineAt && u.appealDeadlineAt.getTime() <= Date.now()) {
        throw new Error("El plazo de 30 días para apelar ya venció.");
      }
      const existing = await db
        .select()
        .from(schema.suspensionAppeals)
        .where(and(eq(schema.suspensionAppeals.userId, args.userId), eq(schema.suspensionAppeals.kind, "suspension"), eq(schema.suspensionAppeals.status, "pending")));
      if (existing.length > 0) throw new Error("Ya tienes una apelación en revisión: KYVA ADMIN la está revisando y te avisará con la decisión.");
      const keys: string[] = [];
      for (const ev of args.evidence) {
        const bytes = decodeImageUpload(ev.dataBase64, ev.mimeType);
        const key = unguessableBlobKey("appeal-evidence", args.userId, "evidence");
        await ctx.blobs.put(key, bytes, { contentType: ev.mimeType });
        keys.push(key);
      }
      const [a] = await db
        .insert(schema.suspensionAppeals)
        .values({
          userId: args.userId,
          kind: "suspension",
          suspendedAt: u.suspendedAt ?? undefined,
          appealDeadlineAt: u.appealDeadlineAt ?? undefined,
          status: "pending",
          appealText: args.appealText.trim(),
          evidenceBlobKeys: JSON.stringify(keys),
        })
        .returning({ id: schema.suspensionAppeals.id });
      const admins = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin"));
      for (const ad of admins) {
        await notify(db, ad.id, "appeal", `Nueva apelación de suspensión de ${u.name} (${u.email}). Revísala en KYVA ADMIN → Apelaciones.`, "admin");
      }
      ctx.invalidateQueries();
      return { appealId: a!.id };
    },
  }),

  getMyAppeal: defineAction({
    description: "Returns the suspended user's own latest suspension appeal with its status and the admin's decision note.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      appeal: z.object({
        id: z.number(),
        kind: z.string(),
        status: z.string(),
        appealText: z.string(),
        evidenceUrls: z.array(z.string()),
        decisionNote: z.string(),
        decidedAt: z.string(),
        createdAt: z.string(),
      }).nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.suspensionAppeals)
        .where(and(eq(schema.suspensionAppeals.userId, args.userId), eq(schema.suspensionAppeals.kind, "suspension")))
        .orderBy(desc(schema.suspensionAppeals.id))
        .limit(1);
      const a = rows[0];
      if (!a) return { appeal: null };
      let keys: string[] = [];
      try {
        const parsed = JSON.parse(a.evidenceBlobKeys || "[]") as unknown;
        if (Array.isArray(parsed)) keys = parsed.filter((k): k is string => typeof k === "string");
      } catch { keys = []; }
      return {
        appeal: {
          id: a.id,
          kind: a.kind,
          status: a.status,
          appealText: a.appealText,
          evidenceUrls: await Promise.all(keys.map((k) => blobUrl(ctx, k))),
          decisionNote: a.decisionNote,
          decidedAt: a.decidedAt ? a.decidedAt.toISOString() : "",
          createdAt: a.createdAt.toISOString(),
        },
      };
    },
  }),

  listAppeals: defineAction({
    description: "KYVA ADMIN + súper admin queue: every suspension appeal and every ban (veto) appeal, pending first, with kind, deadline, status, who decided it and the evidence. The lazy 30-day expiry pass runs first, so expired suspensions never linger in the queue.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({
      appeals: z.array(z.object({
        id: z.number(),
        kind: z.string(),
        userId: z.number(),
        userName: z.string(),
        userEmail: z.string(),
        contactName: z.string(),
        contactEmail: z.string(),
        contactUsername: z.string(),
        bannedIdentityId: z.number(),
        status: z.string(),
        appealText: z.string(),
        evidenceUrls: z.array(z.string()),
        suspendedAt: z.string(),
        appealDeadlineAt: z.string(),
        decidedBy: z.number(),
        decidedByName: z.string(),
        decidedAt: z.string(),
        decisionNote: z.string(),
        createdAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      await processExpiredSuspensions(db, ctx);
      const rows = await db.select().from(schema.suspensionAppeals).orderBy(desc(schema.suspensionAppeals.id));
      const out = [];
      for (const a of rows) {
        const u = a.userId ? (await db.select().from(schema.users).where(eq(schema.users.id, a.userId)).limit(1))[0] : undefined;
        const decider = a.decidedBy ? (await db.select().from(schema.users).where(eq(schema.users.id, a.decidedBy)).limit(1))[0] : undefined;
        let keys: string[] = [];
        try {
          const parsed = JSON.parse(a.evidenceBlobKeys || "[]") as unknown;
          if (Array.isArray(parsed)) keys = parsed.filter((k): k is string => typeof k === "string");
        } catch { keys = []; }
        out.push({
          id: a.id,
          kind: a.kind,
          userId: a.userId ?? 0,
          userName: u?.name ?? "",
          userEmail: u?.email ?? "",
          contactName: a.contactName,
          contactEmail: a.contactEmail,
          contactUsername: a.contactUsername,
          bannedIdentityId: a.bannedIdentityId ?? 0,
          status: a.status,
          appealText: a.appealText,
          evidenceUrls: await Promise.all(keys.map((k) => blobUrl(ctx, k))),
          suspendedAt: a.suspendedAt ? a.suspendedAt.toISOString() : "",
          appealDeadlineAt: a.appealDeadlineAt ? a.appealDeadlineAt.toISOString() : "",
          decidedBy: a.decidedBy ?? 0,
          decidedByName: decider?.name ?? "",
          decidedAt: a.decidedAt ? a.decidedAt.toISOString() : "",
          decisionNote: a.decisionNote,
          createdAt: a.createdAt.toISOString(),
        });
      }
      // Pending first, then newest.
      out.sort((x, y) => (x.status === "pending" ? 0 : 1) - (y.status === "pending" ? 0 : 1) || y.createdAt.localeCompare(x.createdAt));
      return { appeals: out };
    },
  }),

  getAppealDetail: defineAction({
    description: "One appeal in full for KYVA ADMIN / súper admin: the appeal + evidence + the account's history (contracts, payments, prior admin actions from admin_audit_log) or, for a ban appeal, its linked banned record.",
    request: z.object({ adminId: z.number().int().positive(), appealId: z.number().int().positive() }),
    response: z.object({
      appeal: z.object({
        id: z.number(),
        kind: z.string(),
        userId: z.number(),
        userName: z.string(),
        userEmail: z.string(),
        contactName: z.string(),
        contactEmail: z.string(),
        contactUsername: z.string(),
        bannedIdentityId: z.number(),
        status: z.string(),
        appealText: z.string(),
        evidenceUrls: z.array(z.string()),
        suspendedAt: z.string(),
        appealDeadlineAt: z.string(),
        decidedBy: z.number(),
        decidedByName: z.string(),
        decidedAt: z.string(),
        decisionNote: z.string(),
        createdAt: z.string(),
      }),
      banned: z.object({ id: z.number(), bannedAt: z.string(), reason: z.string() }).nullable(),
      history: z.object({
        contracts: z.array(z.object({ id: z.number(), title: z.string(), amount: z.number(), status: z.string(), otherName: z.string(), createdAt: z.string() })),
        payments: z.array(z.object({ id: z.number(), amount: z.number(), method: z.string(), status: z.string(), reference: z.string(), createdAt: z.string() })),
        adminActions: z.array(z.object({ id: z.number(), actorName: z.string(), action: z.string(), detail: z.string(), createdAt: z.string() })),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const a = (await db.select().from(schema.suspensionAppeals).where(eq(schema.suspensionAppeals.id, args.appealId)).limit(1))[0];
      if (!a) throw new Error("Apelación no encontrada.");
      const u = a.userId ? (await db.select().from(schema.users).where(eq(schema.users.id, a.userId)).limit(1))[0] : undefined;
      const decider = a.decidedBy ? (await db.select().from(schema.users).where(eq(schema.users.id, a.decidedBy)).limit(1))[0] : undefined;
      let keys: string[] = [];
      try {
        const parsed = JSON.parse(a.evidenceBlobKeys || "[]") as unknown;
        if (Array.isArray(parsed)) keys = parsed.filter((k): k is string => typeof k === "string");
      } catch { keys = []; }
      const appeal = {
        id: a.id,
        kind: a.kind,
        userId: a.userId ?? 0,
        userName: u?.name ?? "",
        userEmail: u?.email ?? "",
        contactName: a.contactName,
        contactEmail: a.contactEmail,
        contactUsername: a.contactUsername,
        bannedIdentityId: a.bannedIdentityId ?? 0,
        status: a.status,
        appealText: a.appealText,
        evidenceUrls: await Promise.all(keys.map((k) => blobUrl(ctx, k))),
        suspendedAt: a.suspendedAt ? a.suspendedAt.toISOString() : "",
        appealDeadlineAt: a.appealDeadlineAt ? a.appealDeadlineAt.toISOString() : "",
        decidedBy: a.decidedBy ?? 0,
        decidedByName: decider?.name ?? "",
        decidedAt: a.decidedAt ? a.decidedAt.toISOString() : "",
        decisionNote: a.decisionNote,
        createdAt: a.createdAt.toISOString(),
      };
      const bannedRow = a.bannedIdentityId
        ? (await db.select().from(schema.bannedIdentities).where(eq(schema.bannedIdentities.id, a.bannedIdentityId)).limit(1))[0]
        : undefined;
      const contracts = a.userId
        ? await db.select().from(schema.contracts).where(or(eq(schema.contracts.clientId, a.userId), eq(schema.contracts.professionalId, a.userId))).orderBy(desc(schema.contracts.id))
        : [];
      const contractOut = [];
      for (const c of contracts.slice(0, 30)) {
        const otherId = c.clientId === a.userId ? c.professionalId : c.clientId;
        const other = otherId > 0 ? (await db.select().from(schema.users).where(eq(schema.users.id, otherId)).limit(1))[0] : undefined;
        contractOut.push({ id: c.id, title: c.title, amount: c.amount, status: c.status, otherName: other?.name ?? "", createdAt: c.createdAt.toISOString() });
      }
      const pays = a.userId
        ? await db.select().from(schema.payments).where(or(eq(schema.payments.userId, a.userId), eq(schema.payments.counterpartyId, a.userId))).orderBy(desc(schema.payments.id))
        : [];
      const audit = a.userId
        ? await db.select().from(schema.adminAuditLog).where(eq(schema.adminAuditLog.targetId, a.userId)).orderBy(desc(schema.adminAuditLog.id))
        : [];
      return {
        appeal,
        banned: bannedRow ? { id: bannedRow.id, bannedAt: bannedRow.bannedAt.toISOString(), reason: bannedRow.reason } : null,
        history: {
          contracts: contractOut,
          payments: pays.slice(0, 30).map((p) => ({ id: p.id, amount: p.amount, method: p.method, status: p.status, reference: p.reference, createdAt: p.createdAt.toISOString() })),
          adminActions: audit.slice(0, 30).map((r) => ({ id: r.id, actorName: r.actorName, action: r.action, detail: r.detail, createdAt: r.createdAt.toISOString() })),
        },
      };
    },
  }),

  resolveAppeal: defineAction({
    description: "KYVA ADMIN / súper admin resolves an appeal. Suspension APPROVED: the account reactivates and everything restores exactly (held cancel fees released). Suspension REJECTED: permanent deletion + lifetime ban (held escrow is refunded to the client first; if it cannot be resolved the rejection is refused with the pending escrow listed). Ban APPROVED: the lifetime veto is lifted so the person can register again (the deleted account is NOT restored). Ban REJECTED: the veto stays. Every decision is logged in admin_audit_log with WHO decided it, when and why.",
    request: z.object({
      adminId: z.number().int().positive(),
      appealId: z.number().int().positive(),
      decision: z.enum(["approved", "rejected"]),
      note: z.string().trim().max(600).default(""),
    }),
    response: z.object({ ok: z.literal(true), action: z.string() }),
    async handler(ctx, args): Promise<{ ok: true; action: string }> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const a = (await db.select().from(schema.suspensionAppeals).where(eq(schema.suspensionAppeals.id, args.appealId)).limit(1))[0];
      if (!a) throw new Error("Apelación no encontrada.");
      if (a.status !== "pending") throw new Error("Esta apelación ya fue resuelta.");
      if (args.decision === "rejected" && args.note.trim().length < 3) {
        throw new Error("Escribe el motivo de la decisión: la persona necesita saber por qué no procedió.");
      }
      const now = new Date();
      const note = args.note.trim();
      let action = "";
      if (a.kind === "ban") {
        if (args.decision === "approved") {
          // Lift the veto so the person can register again. The
          // deleted account is NOT restored (it was deleted
          // permanently); only the ban row goes away.
          if (a.bannedIdentityId) {
            await db.delete(schema.bannedIdentities).where(eq(schema.bannedIdentities.id, a.bannedIdentityId));
          } else {
            // No linked ban row (email hash matched nothing): still
            // clear any ban rows matching the appeal's email hash, so
            // the approval actually lets them register again.
            const h = a.emailHash;
            if (h) await db.delete(schema.bannedIdentities).where(eq(schema.bannedIdentities.emailHash, h));
          }
          action = "ban_appeal_approved";
        } else {
          action = "ban_appeal_rejected";
        }
        await db
          .update(schema.suspensionAppeals)
          .set({ status: args.decision === "approved" ? "approved" : "rejected", decidedBy: args.adminId, decidedAt: now, decisionNote: note })
          .where(eq(schema.suspensionAppeals.id, a.id));
        // The veto decision MUST reach the person at the email they
        // typed in the public form — the form promises it
        // ("te avisará con la decisión al correo que indicaste") and
        // until now that email did not exist. Unregistered recipient:
        // the deleted account has no user row to notify.
        if (a.contactEmail) {
          await bestEffort("resolveAppeal ban decision email", () =>
            sendUserEmailToAddress(ctx, db, {
              to: a.contactEmail,
              name: a.contactName ?? "",
              kind: "ban_appeal_resolved",
              sourceId: a.id,
              subject: args.decision === "approved"
                ? "Tu apelación de veto en KYVA fue aprobada: ya puedes registrarte de nuevo"
                : "Tu apelación de veto en KYVA no procedió",
              bodyText: args.decision === "approved"
                ? `Tu apelación de veto en KYVA fue aprobada.\n\nEl veto se levantó y ya puedes registrarte de nuevo en KYVA. Tu cuenta anterior no se restaura (se eliminó de forma permanente): crea una cuenta nueva con el correo que quieras.${note ? `\n\nNota de KYVA ADMIN: ${note}` : ""}`
                : `Tu apelación de veto en KYVA no procedió.\n\nEl veto sigue vigente y no podrás registrarte de nuevo en KYVA.\n\nMotivo: ${note}`,
              subjectEn: args.decision === "approved"
                ? "Your KYVA ban appeal was approved: you can register again"
                : "Your KYVA ban appeal was not approved",
              bodyTextEn: args.decision === "approved"
                ? `Your KYVA ban appeal was approved.\n\nThe ban was lifted and you can register on KYVA again. Your previous account is not restored (it was permanently deleted): please create a new account.${note ? `\n\nNote from KYVA ADMIN: ${note}` : ""}`
                : `Your KYVA ban appeal was not approved.\n\nThe ban stays in place and you cannot register on KYVA again.\n\nReason: ${note}`,
            }),
          );
        }
      } else {
        // Suspension appeal.
        const u = a.userId ? (await db.select().from(schema.users).where(eq(schema.users.id, a.userId)).limit(1))[0] : undefined;
        if (!u) throw new Error("La cuenta apelada ya no existe.");
        if (args.decision === "approved") {
          await db
            .update(schema.users)
            .set({ status: "active", suspendedAt: null, suspensionReason: "", appealDeadlineAt: null })
            .where(eq(schema.users.id, u.id));
          const released = await releaseHeldCancelFees(db, u.id);
          if (released > 0) {
            await notifyUser(ctx, db, u.id, "payment", `Tu apelación salió a tu favor y se te acreditaron ${moneyFmt(released)} en tu KYVA WALLET: eran tarifas de cancelación retenidas mientras tu cuenta estaba suspendida.`, "wallet", { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Tu apelación salió a tu favor y se te acreditaron ${moneyFmt(released)} en tu KYVA WALLET: eran tarifas de cancelación retenidas mientras tu cuenta estaba suspendida.` });
          }
          await notifyUser(ctx, db, u.id, "suspension", `Tu apelación salió A TU FAVOR: tu cuenta fue reactivada y tus chats y todo lo que tenías se restablecieron como los dejaste. Bienvenido de vuelta a KYVA.${note ? ` Nota de KYVA ADMIN: ${note}` : ""}`, "account", { kind: "suspension", subject: "Tu cuenta KYVA", bodyText: `Tu apelación salió A TU FAVOR: tu cuenta fue reactivada y tus chats y todo lo que tenías se restablecieron como los dejaste. Bienvenido de vuelta a KYVA.${note ? ` Nota de KYVA ADMIN: ${note}` : ""}` });
          action = "appeal_approved";
        } else {
          // Rejection = permanent deletion + lifetime ban. Tell them
          // FIRST, while the account (and its email) still exists:
          // the deletion right after this removes both.
          await bestEffort("resolveAppeal rejection email", () =>
            notifyUser(ctx, db, u.id, "suspension", `Tu apelación no procedió: tu cuenta se eliminará de forma permanente y quedarás vetado de por vida en KYVA. Motivo: ${note}`, "account", {
              kind: "appeal",
              subject: "Tu apelación en KYVA no procedió",
              bodyText: `Tu apelación en KYVA no procedió.\n\nMotivo: ${note}\n\nTu cuenta se eliminará de forma permanente y quedarás vetado de por vida en KYVA: no podrás registrarte de nuevo.`,
              subjectEn: "Your KYVA appeal was not approved",
              bodyTextEn: `Your KYVA appeal was not approved.\n\nReason: ${note}\n\nYour account will be permanently deleted and you will be banned from KYVA for life: you will not be able to register again.`,
              sourceId: a.id,
            }),
          );
          // Held escrow is refunded to the client FIRST; deleteAccountPermanently
          // throws (and nothing is deleted) when it cannot be resolved.
          const { refundedContracts } = await deleteAccountPermanently(db, ctx, u.id, "appeal_rejected");
          action = "appeal_rejected";
          await logAdminAction(db, {
            actorId: admin[0].id,
            actorName: admin[0].name,
            actorRole: admin[0].isSuperAdmin ? "super_admin" : "admin",
            action: "account_deleted",
            targetType: "user",
            targetId: u.id,
            targetName: u.name,
            detail: `Cuenta eliminada de forma permanente tras apelación rechazada (veto de por vida).${refundedContracts.length > 0 ? ` Escrow reembolsado en contrataciones: ${refundedContracts.join(", ")}.` : ""}`,
          });
        }
        await db
          .update(schema.suspensionAppeals)
          .set({ status: args.decision === "approved" ? "approved" : "rejected", decidedBy: args.adminId, decidedAt: now, decisionNote: note })
          .where(eq(schema.suspensionAppeals.id, a.id));
      }
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: admin[0].isSuperAdmin ? "super_admin" : "admin",
        action,
        targetType: "appeal",
        targetId: a.id,
        targetName: a.kind === "ban" ? `Apelación de veto — ${a.contactName || a.contactEmail}` : `Apelación de suspensión — usuario #${a.userId ?? 0}`,
        detail: args.decision === "approved"
          ? `Apelación ${a.kind === "ban" ? "de veto" : "de suspensión"} APROBADA.${note ? ` Motivo: ${note}` : ""}`
          : `Apelación ${a.kind === "ban" ? "de veto" : "de suspensión"} RECHAZADA. Motivo: ${note}`,
      });
      ctx.invalidateQueries();
      return { ok: true as const, action };
    },
  }),

  listBannedIdentities: defineAction({
    description: "KYVA ADMIN + súper admin list of lifetime-banned identities: banned date, reason and linked appeal state. Hashes and plaintext identifiers are NEVER returned — the list identifies a row only by its linked appeal's contact data (when the person appealed) and its dates.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({
      banned: z.array(z.object({
        id: z.number(),
        bannedAt: z.string(),
        reason: z.string(),
        appealStatus: z.string(),
        appealContactName: z.string(),
        appealContactEmail: z.string(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const rows = await db.select().from(schema.bannedIdentities).orderBy(desc(schema.bannedIdentities.id));
      const appeals = await db.select().from(schema.suspensionAppeals).where(eq(schema.suspensionAppeals.kind, "ban"));
      return {
        banned: rows.map((b) => {
          const linked = appeals
            .filter((x) => x.bannedIdentityId === b.id || (x.emailHash !== "" && x.emailHash === b.emailHash))
            .sort((x, y) => y.id - x.id)[0];
          return {
            id: b.id,
            bannedAt: b.bannedAt.toISOString(),
            reason: b.reason,
            appealStatus: linked?.status ?? "",
            appealContactName: linked?.contactName ?? "",
            appealContactEmail: linked?.contactEmail ?? "",
          };
        }),
      };
    },
  }),

  adminResolveReport: defineAction({
    description: "Admin resolves or dismisses a moderation report.",
    request: z.object({
      adminId: z.number().int().positive(),
      reportId: z.number().int().positive(),
      status: z.enum(["resolved", "dismissed"]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const repRow = (await db.select().from(schema.reports).where(eq(schema.reports.id, args.reportId)).limit(1))[0];
      await db.update(schema.reports).set({ status: args.status }).where(eq(schema.reports.id, args.reportId));
      // The reporter was never told the outcome until now: they learn
      // the decision — in-app + email (best-effort), in plain words.
      if (repRow) {
        await bestEffort("adminResolveReport reporter notice", () =>
          notifyUser(ctx, db, repRow.reporterId, "report", args.status === "resolved"
            ? `KYVA revisó tu reporte: tomamos medidas sobre lo que reportaste. Gracias por avisar.`
            : `KYVA revisó tu reporte y no encontró motivo para tomar medidas esta vez. Gracias por avisar.`, "account", {
            kind: "report_resolved",
            subject: args.status === "resolved" ? "KYVA revisó tu reporte: tomamos medidas" : "KYVA revisó tu reporte",
            bodyText: args.status === "resolved"
              ? `KYVA revisó tu reporte y tomamos medidas sobre lo que reportaste.\n\nTu reporte decía: “${repRow.reason}”\n\nGracias por ayudarnos a cuidar la plataforma.`
              : `KYVA revisó tu reporte y no encontró motivo para tomar medidas esta vez.\n\nTu reporte decía: “${repRow.reason}”\n\nGracias por ayudarnos a cuidar la plataforma. Si ves algo más, puedes reportarlo de nuevo.`,
            subjectEn: args.status === "resolved" ? "KYVA reviewed your report: we took action" : "KYVA reviewed your report",
            bodyTextEn: args.status === "resolved"
              ? `KYVA reviewed your report and took action on what you reported.\n\nYour report said: "${repRow.reason}"\n\nThank you for helping us keep the platform safe.`
              : `KYVA reviewed your report and found no reason to take action this time.\n\nYour report said: "${repRow.reason}"\n\nThank you for helping us keep the platform safe. If you see anything else, you can report it again.`,
            sourceId: args.reportId,
          }),
        );
      }
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: "admin",
        action: args.status === "resolved" ? "report_resolved" : "report_dismissed",
        targetType: "report",
        targetId: args.reportId,
        targetName: repRow ? `${repRow.targetType} #${repRow.targetId}` : `reporte #${args.reportId}`,
        detail: repRow?.reason ?? "",
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

// ---------- KYVA AI MATCH ----------

  aiMatch: defineAction({
    description: "KYVA AI MATCH: parses a natural-language need (category, specialty, location, budget, modality, urgency, experience) and ranks real professionals with the reasons each one matches. Never invents credentials, availability or ratings.",
    request: z.object({
      text: z.string().trim().min(10).max(600),
      lang: z.enum(["es", "en"]).default("es"),
      // Optional caller id (0 = anonymous visitor) for per-user AI quotas.
      userId: z.number().int().min(0).default(0),
    }),
    response: z.object({
      parsed: z.object({
        category: z.string(),
        specialty: z.string(),
        location: z.string(),
        budget: z.number(),
        modality: z.string(),
        urgency: z.string(),
        yearsExperience: z.number(),
      }),
      matches: z.array(
        profileShape.extend({ score: z.number(), reasons: z.array(z.string()) }),
      ),
      // Real related professionals shown ONLY as suggestions when
      // nothing matched (same category, any location/price), clearly
      // labeled in the UI as suggestions — never as results of the
      // search. Empty when there is nothing real to suggest.
      suggestions: z.array(profileShape),
      // What the input turned out to be: "match" (a professional
      // search), "answer" (a platform question the KB answers) or
      // "contact" (the user needs a human / Contact Us). `answer`
      // carries the response for the last two; null for matches.
      kind: z.string(),
      answer: z
        .object({
          topic: z.string(),
          title: z.string(),
          body: z.string(),
          links: z.array(z.string()),
        })
        .nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      // AI abuse guard: every call spends real model inference, so it is
      // metered — a shared hourly ceiling protects the platform quota and
      // signed-in users get their own budget on top of it. Blocked calls
      // are recorded in the anti-abuse log like every other write.
      if (args.userId > 0) await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, "global:ai_match", "ai_match", 240, 60);
      if (args.userId > 0) await enforceRateLimit(db, `user:${args.userId}`, "ai_match", 30, 60);
      await ensureSeed(db);
      const en = args.lang === "en";
      const emptyParsed = {
        category: "", specialty: "", location: "", budget: 0,
        modality: "", urgency: "", yearsExperience: 0,
      };
      const norm = normalizeText(args.text);
      // 1) PLATFORM QUESTION? Answer it from the knowledge base — the
      // answer is written from the platform's own constants, never
      // invented. This runs BEFORE any inference, so questions never
      // spend model calls and never come back as fake "matches".
      const qa = matchPlatformAnswer(norm, en);
      if (qa) {
        return { parsed: emptyParsed, matches: [], suggestions: [], kind: "answer", answer: qa };
      }
      // 2) CONTACT INTENT? The user needs a human: say so and send
      // them to Contáctanos with a direct link. Never a dead end.
      if (isContactIntent(norm)) {
        return {
          parsed: emptyParsed, matches: [], suggestions: [], kind: "contact",
          answer: {
            topic: "contact",
            title: en ? "Talk to a human at KYVA" : "Hablar con un humano en KYVA",
            body: en
              ? "For this, the best path is a human at KYVA: write to us from Contact Us and tell us what you need — the KYVA team answers there. If it is about a contract, include its title so we can find it fast."
              : "Para esto, el mejor camino es un humano de KYVA: escríbenos desde Contáctanos y cuéntanos qué necesitas — ahí te responde el equipo de KYVA. Si es sobre una contratación, incluye su título para encontrarla rápido.",
            links: ["contact", "help"],
          },
        };
      }
      const catNames = CATEGORIES.map((c) => c[0]);
      const parsedSchema = z.object({
        category: z.string(),
        specialty: z.string(),
        location: z.string(),
        budget: z.number(),
        modality: z.string(),
        urgency: z.string(),
        yearsExperience: z.number(),
      });
      let parsed: z.infer<typeof parsedSchema> = {
        category: "", specialty: "", location: "", budget: 0,
        modality: "", urgency: "", yearsExperience: 0,
      };
      // Loaded before parsing: the deterministic fallback reads the
      // real catalog (locations and specialties that actually exist)
      // instead of guessing. Suspended accounts never rank: they are
      // out of the public marketplace everywhere, AI MATCH included.
      const allProfileRows = await db.select().from(schema.profiles);
      const allUserRows = await db.select().from(schema.users);
      const suspendedUserIds = new Set(allUserRows.filter((u) => u.status === "suspended").map((u) => u.id));
      const rows = allProfileRows.filter((p) => !suspendedUserIds.has(p.userId));
      try {
        const out = await ctx.inference.complete(
          `Analiza esta necesidad de servicio escrita en lenguaje natural y extrae los campos. ` +
            `Las categorías válidas son exactamente: ${catNames.join(", ")}. ` +
            `Si la necesidad encaja en una de ellas, category debe ser ese nombre exacto; si no encaja en ninguna, deja category vacío. ` +
            `specialty: la especialidad concreta mencionada o inferida del texto (vacío si no hay). ` +
            `location: ciudad/estado mencionados (vacío si no hay). ` +
            `budget: presupuesto en pesos mexicanos como número entero (0 si no se menciona). ` +
            `modality: "presencial", "remoto" o vacío. urgency: "baja", "media", "alta" o vacío. ` +
            `yearsExperience: años mínimos de experiencia pedidos (0 si no se mencionan). ` +
            `Necesidad: "${args.text}"`,
          { schema: parsedSchema },
        );
        parsed = {
          category: catNames.includes(out.category) ? out.category : "",
          specialty: out.specialty ?? "",
          location: out.location ?? "",
          budget: Math.max(0, Math.round(out.budget ?? 0)),
          modality: ["presencial", "remoto"].includes(out.modality) ? out.modality : "",
          urgency: ["baja", "media", "alta"].includes(out.urgency) ? out.urgency : "",
          yearsExperience: Math.max(0, Math.round(out.yearsExperience ?? 0)),
        };
      } catch {
        // Deterministic fallback (this is the PRODUCTION path wherever
        // no inference key is configured, so it has to be genuinely
        // good, not a stub): profession keywords per category, budget
        // and modality/urgency read straight from the text, and
        // location/specialty matched against the values that really
        // exist in the catalog — never invented.
        const norm = normalizeText(args.text);
        const CATEGORY_KEYWORDS: Record<string, string[]> = {
          "Legal": ["abogad", "juridic", "legal", "demanda", "divorcio", "contrato", "mercantil", "notari", "lawyer", "attorney"],
          "Salud y psicología": ["psicolog", "terapia", "ansiedad", "depresion", "medic", "doctor", "salud", "therap", "psycholog"],
          "Diseño": ["diseno", "logotipo", "branding", "identidad visual", "designer", "graphic design"],
          "Tecnología": ["desarrollador", "programador", "sitio web", "pagina web", "tienda en linea", "software", "aplicacion", "developer", "website"],
          "Hogar y construcción": ["remodelacion", "construccion", "arquitect", "albanil", "construction", "remodel"],
          "Oficios técnicos": ["electricista", "plomero", "mecanico", "instalacion electrica", "reparacion", "electrician", "plumber"],
          "Finanzas y contabilidad": ["contador", "contabilidad", "impuestos", "nomina", "fiscal", "accountant", "taxes"],
          "Marketing": ["marketing", "redes sociales", "publicidad", "social media", "community manager"],
          "Fotografía y video": ["fotograf", "fotografia", "video", "photograph"],
          "Educación": ["profesor", "tutor", "clases", "curso", "maestro", "teacher", "tutoring"],
          "Eventos": ["evento", "organizador de eventos", "event planner"],
          "Limpieza": ["limpieza", "cleaning"],
          "Transporte": ["mudanza", "flete", "transporte", "moving"],
          "Consultoría": ["consultor", "consultoria", "estrategia de negocio", "consulting"],
          "Belleza y bienestar": ["estilista", "spa", "maquillaje", "belleza", "beauty", "salon"],
        };
        let category = "";
        for (const [name, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
          if (keywords.some((k) => norm.includes(normalizeText(k)))) { category = name; break; }
        }
        if (!category) {
          const hit = CATEGORIES.find(([name]) => norm.includes(normalizeText(name).split(" ")[0]!));
          if (hit) category = hit[0];
        }
        const money = norm.match(/\$\s*(\d[\d.,]*)/) ?? norm.match(/presupuesto[^0-9]{0,16}(\d[\d.,]*)/);
        const budget = money ? Number.parseInt(money[1]!.replace(/[.,]/g, ""), 10) || 0 : 0;
        let location = "";
        if (norm.includes("cdmx") && rows.some((p) => p.location.includes("Ciudad de México"))) {
          location = "Ciudad de México";
        } else {
          const segments = new Set<string>();
          for (const p of rows) for (const seg of p.location.split(",")) segments.add(seg.trim());
          for (const seg of segments) {
            if (seg.length >= 4 && norm.includes(normalizeText(seg))) { location = seg; break; }
          }
        }
        let specialty = "";
        const phrases = new Set<string>();
        for (const p of rows) for (const s of p.specialties.split(",")) phrases.add(s.trim());
        const sortedPhrases = [...phrases].sort((a, b) => b.length - a.length);
        for (const phrase of sortedPhrases) {
          if (phrase.length >= 4 && norm.includes(normalizeText(phrase))) { specialty = phrase; break; }
        }
        const modality = /en linea|remoto|videollamada|online|a distancia/.test(norm)
          ? "remoto"
          : norm.includes("presencial")
            ? "presencial"
            : "";
        const urgency = /urgente|urgencia|cuanto antes|asap/.test(norm) ? "alta" : "";
        parsed = { ...parsed, category, specialty, location, budget, modality, urgency };
      }

      const scored: Array<{ p: ProfileRow; score: number; reasons: string[] }> = [];
      for (const p of rows) {
        let score = 0;
        const reasons: string[] = [];
        // TOPICAL GATE (owner rule, 2026-12-08): a profile only ranks
        // when it REALLY matches what was asked — same category, the
        // specialty, or a text hit on the need itself. Modality,
        // budget, experience and verified identity add score, but they
        // can never CREATE a match on their own: a verified identity
        // alone used to rank everyone (+4) and the user was shown
        // "nearby" professionals as if they were what they asked for.
        // No topical hit = no match, and the client says so plainly.
        let topical = false;
        if (parsed.category && p.category === parsed.category) {
          score += 40;
          topical = true;
          reasons.push(en ? `Category: ${p.category}` : `Categoría: ${p.category}`);
        }
        if (parsed.specialty) {
          const hay = normalizeText(`${p.specialties} ${p.headline}`);
          if (textMatches(hay, parsed.specialty)) {
            score += 25;
            topical = true;
            reasons.push(en ? `Specialty matches “${parsed.specialty}”` : `Especialidad afín: ${parsed.specialty}`);
          }
        }
        if (parsed.location && normalizeText(p.location).includes(normalizeText(parsed.location))) {
          score += 15;
          reasons.push(en ? `Located in ${p.location}` : `Ubicación: ${p.location}`);
        }
        if (parsed.modality && (p.modality === parsed.modality || p.modality === "ambos")) {
          score += 8;
          reasons.push(en ? "Modality compatible" : "Modalidad compatible");
        }
        if (parsed.budget > 0 && p.priceFrom > 0 && p.priceFrom <= parsed.budget) {
          score += 8;
          reasons.push(en ? `From $${p.priceFrom.toLocaleString("en-US")} MXN, within your budget` : `Desde $${p.priceFrom.toLocaleString("es-MX")} MXN, dentro de tu presupuesto`);
        }
        if (parsed.yearsExperience > 0 && p.yearsExperience >= parsed.yearsExperience) {
          score += 6;
          reasons.push(en ? `${p.yearsExperience} years of experience` : `${p.yearsExperience} años de experiencia`);
        }
        if (p.identityVerified) {
          score += 4;
          reasons.push(en ? "Identity verified by KYVA" : "Identidad verificada por KYVA");
        }
        const textHit = textMatches(`${p.businessName} ${p.headline} ${p.category} ${p.specialties} ${p.location}`, args.text);
        if (textHit) {
          score += 10;
          topical = true;
        }
        if (topical && score > 0) scored.push({ p, score, reasons });
      }
      scored.sort((a, b) => b.score - a.score);
      const top = scored.slice(0, 6);
      const matches = await Promise.all(
        top.map(async (s) => ({ ...(await toProfile(db, s.p, ctx)), score: s.score, reasons: s.reasons })),
      );
      // Suggestions, ONLY when nothing matched and the need parsed into
      // a real category: up to 3 real professionals from that same
      // category (any location, any price), best track record first.
      // They are returned apart from `matches` so the UI can label
      // them honestly as suggestions, never as results.
      let suggestions: Array<z.infer<typeof profileShape>> = [];
      if (matches.length === 0 && parsed.category) {
        const sameCat = rows.filter((p) => p.category === parsed.category);
        const ranked = await Promise.all(sameCat.map((p) => toProfile(db, p, ctx)));
        ranked.sort((a, b) => b.completedContracts - a.completedContracts || (b.rating ?? 0) - (a.rating ?? 0));
        suggestions = ranked.slice(0, 3);
      }
      // No matches and the text reads as a QUESTION (not a search):
      // the AI cannot resolve it from the catalog, so it says so and
      // routes to a human instead of leaving the user with nothing.
      if (matches.length === 0 && looksLikeQuestion(norm, args.text)) {
        return {
          parsed, matches: [], suggestions, kind: "contact",
          answer: {
            topic: "unresolved_question",
            title: en ? "I can't resolve that one — a human can" : "Esa duda no la puedo resolver yo — un humano sí",
            body: en
              ? "I searched KYVA and found no professional for that, and your question isn't one I can answer from what the platform knows. Write to us from Contact Us and the KYVA team will answer you there."
              : "Busqué en KYVA y no encontré un profesional para eso, y tu pregunta no es una que pueda responder con lo que la plataforma sabe. Escríbenos desde Contáctanos y el equipo de KYVA te responde ahí.",
            links: ["contact", "help"],
          },
        };
      }
      return { parsed, matches, suggestions, kind: "match", answer: null };
    },
  }),

  // ---------- KYVA BRIEF ----------

  briefAssist: defineAction({
    description: "KYVA BRIEF: turns structured brief fields (description, objectives, budget, dates, deliverables, requirements, location, modality) into a clear, well-structured request draft the client can review and publish.",
    request: z.object({
      description: z.string().trim().min(10).max(1200),
      objectives: z.string().trim().max(600).default(""),
      budget: z.number().int().min(0).max(100000000).default(0),
      desiredDate: z.string().trim().max(60).default(""),
      deliverables: z.string().trim().max(600).default(""),
      requirements: z.string().trim().max(600).default(""),
      location: z.string().trim().max(120).default(""),
      modality: z.enum(["presencial", "remoto", "ambos"]).default("ambos"),
      category: z.string().trim().max(60).default(""),
      lang: z.enum(["es", "en"]).default("es"),
      // Optional caller id (0 = not reported) for per-user AI quotas.
      userId: z.number().int().min(0).default(0),
    }),
    response: z.object({
      title: z.string(),
      description: z.string(),
      specialty: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      // Same AI abuse guard as AI MATCH: metered inference, shared hourly
      // ceiling plus a per-user budget when the caller is signed in.
      if (args.userId > 0) await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, "global:brief_assist", "brief_assist", 240, 60);
      if (args.userId > 0) await enforceRateLimit(db, `user:${args.userId}`, "brief_assist", 30, 60);
      const briefSchema = z.object({
        title: z.string(),
        description: z.string(),
        specialty: z.string(),
      });
      try {
        const out = await ctx.inference.complete(
          `Eres KYVA BRIEF, un asistente que convierte la información de un cliente en una solicitud de servicio clara y profesional que los profesionales puedan cotizar. ` +
            `Redacta en ${args.lang === "en" ? "inglés" : "español"}. ` +
            `title: un título breve y concreto (máximo 120 caracteres) que empiece describiendo la necesidad. ` +
            `description: un texto estructurado con párrafos cortos que incluya, solo si el cliente los dio: la situación, los objetivos, los entregables esperados, los requisitos y la fecha deseada. No inventes datos que el cliente no proporcionó. ` +
            `specialty: la especialidad más adecuada en 2-4 palabras (vacío si no es clara). ` +
            `Datos del cliente — descripción: ${args.description}. Objetivos: ${args.objectives || "(no indicados)"}. ` +
            `Entregables: ${args.deliverables || "(no indicados)"}. Requisitos: ${args.requirements || "(no indicados)"}. ` +
            `Ubicación: ${args.location || "(no indicada)"}. Fecha deseada: ${args.desiredDate || "(no indicada)"}. Categoría: ${args.category || "(sin categoría)"}.`,
          { schema: briefSchema },
        );
        return {
          title: out.title.slice(0, 160),
          description: out.description.slice(0, 2000),
          specialty: (out.specialty ?? "").slice(0, 80),
        };
      } catch {
        // Deterministic fallback: assemble the brief from the given fields.
        const parts = [args.description];
        if (args.objectives) parts.push(`Objetivos: ${args.objectives}`);
        if (args.deliverables) parts.push(`Entregables esperados: ${args.deliverables}`);
        if (args.requirements) parts.push(`Requisitos: ${args.requirements}`);
        if (args.desiredDate) parts.push(`Fecha deseada: ${args.desiredDate}`);
        return {
          title: args.description.slice(0, 120),
          description: parts.join("\n\n").slice(0, 2000),
          specialty: "",
        };
      }
    },
  }),

  // ---------- KYVA COMPARE ----------

  compareProposals: defineAction({
    description: "KYVA COMPARE: returns up to 4 proposals of one request side by side with the professional's real experience, rating, modality and verification state. Neutral: no paid boosting.",
    request: z.object({
      userId: z.number().int().positive(),
      proposalIds: z.array(z.number().int().positive()).min(2).max(4),
    }),
    response: z.object({
      items: z.array(
        proposalShape.extend({
          experience: z.number(),
          rating: z.number().nullable(),
          reviewCount: z.number(),
          modality: z.string(),
          location: z.string(),
          identityVerified: z.boolean(),
          credentialsReviewed: z.boolean(),
          availableNow: z.boolean(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.proposals).where(inArray(schema.proposals.id, args.proposalIds));
      if (rows.length !== args.proposalIds.length) throw new Error("Algunas propuestas ya no están disponibles.");
      const requestIds = new Set(rows.map((r) => r.requestId));
      if (requestIds.size !== 1) throw new Error("Solo puedes comparar propuestas de la misma solicitud.");
      const req = (await db.select().from(schema.requests).where(eq(schema.requests.id, rows[0]!.requestId)).limit(1))[0];
      if (!req || req.clientId !== args.userId) throw new Error("Solo el dueño de la solicitud puede comparar sus propuestas.");
      const items = [];
      for (const p of rows) {
        const base = await toProposal(db, p, ctx);
        const profRows = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, p.professionalId)).limit(1);
        const prof = profRows[0];
        const { rating, reviewCount } = await ratingFor(db, p.professionalId);
        items.push({
          ...base,
          experience: prof?.yearsExperience ?? 0,
          rating,
          reviewCount,
          modality: prof?.modality ?? "",
          location: prof?.location ?? "",
          identityVerified: prof?.identityVerified ?? false,
          credentialsReviewed: prof?.credentialsReviewed ?? false,
          availableNow: prof ? prof.availabilityStatus === "disponible" : false,
        });
      }
      // Preserve the order the client selected.
      items.sort((a, b) => args.proposalIds.indexOf(a.id) - args.proposalIds.indexOf(b.id));
      return { items };
    },
  }),

  // ---------- KYVA BOOKING / AGENDA ----------

  createBooking: defineAction({
    description: "KYVA AGENDA: books an appointment day/time with a professional and notifies them instantly (in-app + Web Push). Solid-infrastructure rules, all enforced server-side: the agenda unlocks ONLY with a confirmed payment — the appointment binds to one of the client's paid contracts (asesorías) with this professional; the date/time must be in the future; it must fall inside the professional's published available days/hours when they set a schedule; and it can never overlap another active appointment of the professional.",
    request: z.object({
      clientId: z.number().int().positive(),
      professionalId: z.number().int().positive(),
      profileId: z.number().int().min(0).default(0),
      serviceId: z.number().int().min(0).default(0),
      contractId: z.number().int().min(0).default(0),
      date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida"),
      time: z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Hora inválida"),
      durationMin: z.number().int().min(15).max(480).default(60),
      modality: z.enum(["presencial", "remoto"]).default("remoto"),
      note: z.string().trim().max(500).default(""),
    }),
    response: z.object({ id: z.number(), contractId: z.number() }),
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (args.clientId === args.professionalId) throw new Error("No puedes reservar una cita contigo mismo.");
      await assertAccountActive(db, args.clientId);
      await enforceRateLimit(db, `user:${args.clientId}`, "create_booking", 30, 60);
      const pro = await db.select().from(schema.users).where(eq(schema.users.id, args.professionalId)).limit(1);
      if (!pro[0] || pro[0].status !== "active") throw new Error("Profesional no encontrado.");
      if (Number.isNaN(new Date(`${args.date}T00:00:00`).getTime())) throw new Error("Fecha inválida.");
      // THE PAID GATE: no confirmed payment, no agenda. The
      // appointment binds to a real paid contract of the pair.
      const paid = await paidContractsBetween(db, args.clientId, args.professionalId);
      if (paid.length === 0) {
        throw new Error("La agenda se desbloquea con el pago: primero paga la asesoría o contratación con este profesional y después podrás agendar tu cita.");
      }
      const contract = args.contractId > 0 ? paid.find((c) => c.id === args.contractId) : paid[0];
      if (!contract) throw new Error("Esa contratación no tiene un pago confirmado con este profesional.");
      // Future-only + the professional's published days/hours + no
      // overlap with their other active appointments.
      assertBookingFuture(args.date, args.time);
      await assertBookingSlot(db, args.professionalId, args.date, args.time, args.durationMin, 0);
      const [b] = await db
        .insert(schema.bookings)
        .values({
          clientId: args.clientId,
          professionalId: args.professionalId,
          profileId: args.profileId > 0 ? args.profileId : null,
          serviceId: args.serviceId > 0 ? args.serviceId : (contract.serviceId ?? null),
          contractId: contract.id,
          date: args.date,
          time: args.time,
          durationMin: args.durationMin,
          modality: args.modality,
          note: args.note,
          status: "pending",
        })
        .returning({ id: schema.bookings.id });
      await notifyUser(ctx, db, args.professionalId, "booking", `Nueva cita agendada para tu asesoría “${contract.title}”: ${args.date} a las ${args.time} (${args.durationMin} min, ${args.modality === "remoto" ? "virtual" : "presencial"}). Confírmala en tu Agenda.`, "bookings", { kind: "booking", subject: "Tu cita en KYVA", bodyText: `Nueva cita agendada para tu asesoría “${contract.title}”: ${args.date} a las ${args.time} (${args.durationMin} min, ${args.modality === "remoto" ? "virtual" : "presencial"}). Confírmala en tu Agenda.` });
      // The client booked it but was never told: their confirmation —
      // in-app + email (best-effort), with date, time and what to do.
      await bestEffort("createBooking client confirmation", () =>
        notifyUser(ctx, db, args.clientId, "booking", `Tu cita con ${pro[0]?.name ?? "tu profesional"} quedó agendada: ${args.date} a las ${args.time} (${args.durationMin} min, ${args.modality === "remoto" ? "virtual" : "presencial"}). Te recordaremos un día antes.`, "bookings", {
          kind: "booking",
          subject: "Tu cita en KYVA quedó agendada",
          bodyText: `Tu cita con ${pro[0]?.name ?? "tu profesional"} quedó agendada.\n\nAsesoría: “${contract.title}”\nFecha y hora: ${args.date} a las ${args.time}\nDuración: ${args.durationMin} min · ${args.modality === "remoto" ? "Virtual" : "Presencial"}\n\nEl profesional debe confirmarla. Te recordaremos un día antes por aquí y por correo. Puedes verla en KYVA → Mi agenda.`,
          subjectEn: "Your KYVA appointment is booked",
          bodyTextEn: `Your appointment with ${pro[0]?.name ?? "your professional"} is booked.\n\nService: "${contract.title}"\nDate and time: ${args.date} at ${args.time}\nDuration: ${args.durationMin} min · ${args.modality === "remoto" ? "Virtual" : "In person"}\n\nThe professional still has to confirm it. We will remind you one day before, here and by email. You can see it in KYVA → My agenda.`,
          sourceId: b!.id,
        }),
      );
      const bookClient = (await db.select().from(schema.users).where(eq(schema.users.id, args.clientId)).limit(1))[0];
      await notifyKyvaForm(ctx, db, {
        form: "booking",
        sourceId: b!.id,
        subject: `[KYVA] Cita agendada: ${args.date} ${args.time} — “${contract.title}”`,
        bodyText: [
          "Se agendó una cita de asesoría (KYVA AGENDA) ligada a una contratación pagada.",
          "",
          `Asesoría: ${contract.title}`,
          `Cliente: ${bookClient?.name ?? ""} (${bookClient?.email ?? ""})`,
          `Fecha y hora: ${args.date} a las ${args.time} (${args.durationMin} min, ${args.modality})`,
        ].join("\n"),
        replyTo: bookClient?.email,
      });
      ctx.invalidateQueries();
      return { id: b!.id, contractId: contract.id };
    },
  }),

  saveWeeklyHours: defineAction({
    description: "KYVA AGENDA: the professional publishes the days and hours they accept appointments (their live availability schedule). Bookings validate against it at creation and reschedule time; clients see it on the profile before picking a day.",
    request: z.object({
      userId: z.number().int().positive(),
      hours: z.array(z.object({
        day: z.number().int().min(0).max(6),
        open: z.boolean(),
        from: z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        to: z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      })).max(7),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      const prof = (await db.select().from(schema.profiles).where(eq(schema.profiles.userId, args.userId)).limit(1))[0];
      if (!prof) throw new Error("Primero crea tu perfil profesional.");
      for (const h of args.hours) {
        if (h.open && timeToMin(h.from) >= timeToMin(h.to)) {
          throw new Error("La hora de cierre debe ser después de la hora de apertura en cada día activo.");
        }
      }
      const clean = [...args.hours].sort((a, b) => a.day - b.day);
      await db.update(schema.profiles).set({ weeklyHours: JSON.stringify(clean) }).where(eq(schema.profiles.id, prof.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  runBookingReminders: defineAction({
    description: "KYVA AGENDA reminders: delivers the 24-hour reminder (in-app + Web Push) for the caller's upcoming appointments to BOTH parties, stamping each booking so nobody is reminded twice. The client calls it when the agenda opens; it is idempotent and safe to call often.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({ sent: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.bookings)
        .where(or(eq(schema.bookings.clientId, args.userId), eq(schema.bookings.professionalId, args.userId)));
      const now = Date.now();
      let sent = 0;
      for (const b of rows) {
        if (b.status !== "pending" && b.status !== "confirmed" && b.status !== "rescheduled") continue;
        if (b.reminderSentAt !== null) continue;
        const start = bookingInstantMs(b.date, b.time);
        const end = start + b.durationMin * 60_000;
        if (start - now > 24 * 3600_000 || end <= now) continue;
        const client = (await db.select().from(schema.users).where(eq(schema.users.id, b.clientId)).limit(1))[0];
        const pro = (await db.select().from(schema.users).where(eq(schema.users.id, b.professionalId)).limit(1))[0];
        // If either party is suspended, nobody is reminded and the
        // stamp is NOT set: the reminder fires after reactivation.
        if (client?.status === "suspended" || pro?.status === "suspended") continue;
        const when = `${b.date} a las ${b.time}`;
        await notifyUser(ctx, db, b.clientId, "booking", `Recordatorio de tu cita con ${pro?.name ?? "tu profesional"}: ${when} (${b.durationMin} min, ${b.modality === "remoto" ? "virtual" : "presencial"}).`, "bookings", { kind: "booking", subject: "Tu cita en KYVA", bodyText: `Recordatorio de tu cita con ${pro?.name ?? "tu profesional"}: ${when} (${b.durationMin} min, ${b.modality === "remoto" ? "virtual" : "presencial"}).` });
        await notifyUser(ctx, db, b.professionalId, "booking", `Recordatorio de tu cita con ${client?.name ?? "tu cliente"}: ${when} (${b.durationMin} min, ${b.modality === "remoto" ? "virtual" : "presencial"}).`, "bookings", { kind: "booking", subject: "Tu cita en KYVA", bodyText: `Recordatorio de tu cita con ${client?.name ?? "tu cliente"}: ${when} (${b.durationMin} min, ${b.modality === "remoto" ? "virtual" : "presencial"}).` });
        await db.update(schema.bookings).set({ reminderSentAt: new Date() }).where(eq(schema.bookings.id, b.id));
        sent++;
      }
      if (sent > 0) ctx.invalidateQueries();
      return { sent };
    },
  }),

  runSubscriptionReminders: defineAction({
    description: "Membership expiry reminders: warns the caller when one of their ACTIVE memberships ends within 7 days, and again the day it expires, in-app + email (best-effort). The client calls it when the app opens or when Membership opens; it is idempotent and safe to call often — the dedup is the user_emails row itself (one per subscription + kind), so a membership is never warned about twice for the same period. No scheduler and no cron: the same lazy pattern as runBookingReminders.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({ sent: z.number(), expiring: z.number(), expired: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = (await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1))[0];
      if (!user || user.status === "suspended") return { sent: 0, expiring: 0, expired: 0 };
      const subs = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.userId, args.userId));
      const now = Date.now();
      let sent = 0;
      let expiring = 0;
      let expired = 0;
      for (const s of subs) {
        if (s.status !== "active") continue;
        const endMs = s.currentPeriodEnd.getTime();
        const endStr = s.currentPeriodEnd.toLocaleDateString("es-MX");
        const planName = planDisplayName(s.plan);
        if (endMs > now && endMs - now <= 7 * 24 * 3600_000) {
          if (await hasUserEmail(db, args.userId, "subscription_expiry_7d", s.id)) continue;
          const days = Math.max(1, Math.ceil((endMs - now) / (24 * 3600_000)));
          await notifyUser(ctx, db, args.userId, "subscription", `Tu membresía ${planName} vence en ${days} día${days === 1 ? "" : "s"} (el ${endStr}). Renuévala desde Mi membresía para no perder tus beneficios.`, "membership", {
            kind: "subscription_expiry_7d",
            subject: "Tu membresía KYVA vence pronto",
            bodyText: `Tu membresía ${planName} vence en ${days} día${days === 1 ? "" : "s"} (el ${endStr}).\n\nPara no perder tus beneficios, renuévala desde KYVA → Mi membresía antes de esa fecha. Si vence, podrás contratarla de nuevo cuando quieras, pero mientras esté vencida no podrás publicar ni enviar propuestas.`,
            subjectEn: "Your KYVA membership expires soon",
            bodyTextEn: `Your ${planName} membership expires in ${days} day${days === 1 ? "" : "s"} (on ${endStr}).\n\nTo keep your benefits, renew it from KYVA → My membership before that date. If it expires, you can buy it again any time, but while it is expired you cannot publish or send proposals.`,
            sourceId: s.id,
          });
          sent++;
          expiring++;
        } else if (endMs <= now) {
          if (await hasUserEmail(db, args.userId, "subscription_expired", s.id)) continue;
          await notifyUser(ctx, db, args.userId, "subscription", `Tu membresía ${planName} venció el ${endStr}. Renuévala desde Mi membresía cuando quieras volver a usarla.`, "membership", {
            kind: "subscription_expired",
            subject: "Tu membresía KYVA venció",
            bodyText: `Tu membresía ${planName} venció el ${endStr}.\n\nMientras esté vencida no podrás publicar solicitudes ni enviar propuestas. Puedes renovarla cuando quieras desde KYVA → Mi membresía: quedará activa de inmediato por 30 días más.`,
            subjectEn: "Your KYVA membership expired",
            bodyTextEn: `Your ${planName} membership expired on ${endStr}.\n\nWhile it is expired you cannot publish requests or send proposals. You can renew it any time from KYVA → My membership: it will be active again immediately for 30 more days.`,
            sourceId: s.id,
          });
          sent++;
          expired++;
        }
      }
      if (sent > 0) ctx.invalidateQueries();
      return { sent, expiring, expired };
    },
  }),

  listBookings: defineAction({
    description: "Lists the user's KYVA AGENDA appointments (as client and as professional) with both parties' names, the paid contract each appointment belongs to and its cancellation-fee record. Appointments whose time already passed are settled lazily on read: confirmed ones complete; never-confirmed ones expire as cancelled with no fee.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      bookings: z.array(
        z.object({
          id: z.number(),
          clientId: z.number(),
          clientName: z.string(),
          professionalId: z.number(),
          professionalName: z.string(),
          profileId: z.number().nullable(),
          contractId: z.number(),
          contractTitle: z.string(),
          date: z.string(),
          time: z.string(),
          durationMin: z.number(),
          modality: z.string(),
          note: z.string(),
          status: z.string(),
          cancelledBy: z.number(),
          cancelFeeMxn: z.number(),
          cancelFeeOtherMxn: z.number(),
          cancelFeePlatformMxn: z.number(),
          role: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.bookings)
        .where(or(eq(schema.bookings.clientId, args.userId), eq(schema.bookings.professionalId, args.userId)))
        .orderBy(desc(schema.bookings.id));
      const now = Date.now();
      const out = [];
      for (const b of rows) {
        // Lazy settlement: an appointment whose end already passed
        // closes itself on read — no scheduler needed, and the
        // agenda the user sees is always current ("al momento").
        let status = b.status;
        if ((status === "pending" || status === "confirmed" || status === "rescheduled") && bookingInstantMs(b.date, b.time) + b.durationMin * 60_000 <= now) {
          status = status === "pending" ? "cancelled" : "completed";
          await db.update(schema.bookings).set({ status, updatedAt: new Date() }).where(eq(schema.bookings.id, b.id));
        }
        const client = await db.select().from(schema.users).where(eq(schema.users.id, b.clientId)).limit(1);
        const pro = await db.select().from(schema.users).where(eq(schema.users.id, b.professionalId)).limit(1);
        const contract = b.contractId
          ? (await db.select().from(schema.contracts).where(eq(schema.contracts.id, b.contractId)).limit(1))[0]
          : undefined;
        out.push({
          id: b.id,
          clientId: b.clientId,
          clientName: client[0]?.name ?? "",
          professionalId: b.professionalId,
          professionalName: pro[0]?.name ?? "",
          profileId: b.profileId ?? null,
          contractId: b.contractId ?? 0,
          contractTitle: contract?.title ?? "",
          date: b.date,
          time: b.time,
          durationMin: b.durationMin,
          modality: b.modality,
          note: b.note,
          status,
          cancelledBy: b.cancelledBy ?? 0,
          cancelFeeMxn: b.cancelFeeMxn,
          cancelFeeOtherMxn: b.cancelFeeOtherMxn,
          cancelFeePlatformMxn: b.cancelFeePlatformMxn,
          role: b.clientId === args.userId ? "client" : "professional",
          createdAt: b.createdAt.toISOString(),
        });
      }
      return { bookings: out };
    },
  }),

  updateBooking: defineAction({
    description: "Confirms, reschedules or cancels a KYVA AGENDA appointment; the other party is notified at once (in-app + Web Push). Rescheduling re-validates the future + the professional's days/hours + overlap. CANCELLATION FEE (owner rule): cancelling costs the canceller $100 MXN, settled through KYVA WALLET in the same operation — $80 are credited to the other party and $20 stay with KYVA — and the full split is recorded on the booking and stated in both notifications.",
    request: z.object({
      userId: z.number().int().positive(),
      bookingId: z.number().int().positive(),
      action: z.enum(["confirm", "reschedule", "cancel"]),
      date: z.string().trim().max(10).default(""),
      time: z.string().trim().max(5).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.bookings).where(eq(schema.bookings.id, args.bookingId)).limit(1);
      const b = rows[0];
      if (!b || (b.clientId !== args.userId && b.professionalId !== args.userId)) throw new Error("Reserva no encontrada.");
      await assertAccountActive(db, args.userId);
      if (b.status === "cancelled" || b.status === "completed") throw new Error("Esta reserva ya está cerrada.");
      const otherId = b.clientId === args.userId ? b.professionalId : b.clientId;
      if (args.action === "confirm") {
        if (b.professionalId !== args.userId) throw new Error("Solo el profesional puede confirmar la cita.");
        await db.update(schema.bookings).set({ status: "confirmed", updatedAt: new Date() }).where(eq(schema.bookings.id, b.id));
        await notifyUser(ctx, db, otherId, "booking", `Tu cita del ${b.date} a las ${b.time} fue confirmada. Te recordaremos antes de la sesión.`, "bookings", { kind: "booking", subject: "Tu cita en KYVA", bodyText: `Tu cita del ${b.date} a las ${b.time} fue confirmada. Te recordaremos antes de la sesión.` });
      } else if (args.action === "cancel") {
        // The cancellation fee settles through KYVA WALLET in the
        // same operation: $100 leave the canceller's wallet, $80
        // land in the other party's wallet, $20 stay with KYVA —
        // and the booking row keeps the auditable split forever.
        // EXCEPTION: when the other party is suspended, their $80 is
        // HELD on the booking (cancelFeeOtherHeld) instead of credited:
        // it is released to them on reactivation, never paid to a
        // suspended account.
        const otherSuspended = await isSuspended(db, otherId);
        await creditWallet(db, args.userId, -BOOKING_CANCEL_FEE_MXN);
        if (!otherSuspended) {
          await creditWallet(db, otherId, BOOKING_CANCEL_FEE_OTHER_MXN);
        }
        await db
          .update(schema.bookings)
          .set({
            status: "cancelled",
            cancelledBy: args.userId,
            cancelFeeMxn: BOOKING_CANCEL_FEE_MXN,
            cancelFeeOtherMxn: otherSuspended ? 0 : BOOKING_CANCEL_FEE_OTHER_MXN,
            cancelFeeOtherHeld: otherSuspended ? BOOKING_CANCEL_FEE_OTHER_MXN : 0,
            cancelFeePlatformMxn: BOOKING_CANCEL_FEE_PLATFORM_MXN,
            updatedAt: new Date(),
          })
          .where(eq(schema.bookings.id, b.id));
        const me = (await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1))[0];
        await notifyUser(ctx, db, otherId, "booking", otherSuspended
          ? `${me?.name ?? "La otra parte"} canceló la cita del ${b.date} a las ${b.time}.`
          : `${me?.name ?? "La otra parte"} canceló la cita del ${b.date} a las ${b.time}. Por la cancelación se te acreditaron ${moneyFmt(BOOKING_CANCEL_FEE_OTHER_MXN)} en tu KYVA WALLET (el 80% de la tarifa de cancelación de ${moneyFmt(BOOKING_CANCEL_FEE_MXN)}; el 20% restante es de KYVA).`, "bookings", { kind: "booking", subject: "Tu cita en KYVA", bodyText: otherSuspended
          ? `${me?.name ?? "La otra parte"} canceló la cita del ${b.date} a las ${b.time}.`
          : `${me?.name ?? "La otra parte"} canceló la cita del ${b.date} a las ${b.time}. Por la cancelación se te acreditaron ${moneyFmt(BOOKING_CANCEL_FEE_OTHER_MXN)} en tu KYVA WALLET (el 80% de la tarifa de cancelación de ${moneyFmt(BOOKING_CANCEL_FEE_MXN)}; el 20% restante es de KYVA).` });
        await notifyUser(ctx, db, args.userId, "booking", otherSuspended
          ? `Cancelaste la cita del ${b.date} a las ${b.time}: se aplicó la tarifa de cancelación de ${moneyFmt(BOOKING_CANCEL_FEE_MXN)} desde tu KYVA WALLET. Los ${moneyFmt(BOOKING_CANCEL_FEE_OTHER_MXN)} de la otra parte quedaron RETENIDOS porque su cuenta está suspendida: se le acreditarán si su cuenta se reactiva.`
          : `Cancelaste la cita del ${b.date} a las ${b.time}: se aplicó la tarifa de cancelación de ${moneyFmt(BOOKING_CANCEL_FEE_MXN)} desde tu KYVA WALLET — ${moneyFmt(BOOKING_CANCEL_FEE_OTHER_MXN)} para la otra parte y ${moneyFmt(BOOKING_CANCEL_FEE_PLATFORM_MXN)} para KYVA.`, "bookings", { kind: "booking", subject: "Tu cita en KYVA", bodyText: otherSuspended
          ? `Cancelaste la cita del ${b.date} a las ${b.time}: se aplicó la tarifa de cancelación de ${moneyFmt(BOOKING_CANCEL_FEE_MXN)} desde tu KYVA WALLET. Los ${moneyFmt(BOOKING_CANCEL_FEE_OTHER_MXN)} de la otra parte quedaron RETENIDOS porque su cuenta está suspendida: se le acreditarán si su cuenta se reactiva.`
          : `Cancelaste la cita del ${b.date} a las ${b.time}: se aplicó la tarifa de cancelación de ${moneyFmt(BOOKING_CANCEL_FEE_MXN)} desde tu KYVA WALLET — ${moneyFmt(BOOKING_CANCEL_FEE_OTHER_MXN)} para la otra parte y ${moneyFmt(BOOKING_CANCEL_FEE_PLATFORM_MXN)} para KYVA.` });
      } else {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(args.date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(args.time)) {
          throw new Error("Para reprogramar indica la nueva fecha y hora.");
        }
        assertBookingFuture(args.date, args.time);
        await assertBookingSlot(db, b.professionalId, args.date, args.time, b.durationMin, b.id);
        await db.update(schema.bookings).set({ status: "rescheduled", date: args.date, time: args.time, reminderSentAt: null, updatedAt: new Date() }).where(eq(schema.bookings.id, b.id));
        await notifyUser(ctx, db, otherId, "booking", `La cita fue reprogramada al ${args.date} a las ${args.time}.`, "bookings", { kind: "booking", subject: "Tu cita en KYVA", bodyText: `La cita fue reprogramada al ${args.date} a las ${args.time}.` });
      }
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  // ---------- KYVA WORKSPACE ----------

  getWorkspace: defineAction({
    description: "KYVA WORKSPACE: tasks, deliverables and status history of one contract, for its client and professional.",
    request: z.object({
      userId: z.number().int().positive(),
      contractId: z.number().int().positive(),
    }),
    response: z.object({
      tasks: z.array(z.object({
        id: z.number(), title: z.string(), done: z.boolean(), authorId: z.number(), createdAt: z.string(),
      })),
      deliverables: z.array(z.object({
        id: z.number(), title: z.string(), note: z.string(), status: z.string(), authorId: z.number(), createdAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1))[0];
      if (!c || (c.clientId !== args.userId && c.professionalId !== args.userId)) throw new Error("Contratación no encontrada.");
      const tasks = await db.select().from(schema.projectTasks).where(eq(schema.projectTasks.contractId, c.id)).orderBy(schema.projectTasks.id);
      const delivs = await db.select().from(schema.projectDeliverables).where(eq(schema.projectDeliverables.contractId, c.id)).orderBy(schema.projectDeliverables.id);
      return {
        tasks: tasks.map((t) => ({ id: t.id, title: t.title, done: t.done, authorId: t.authorId, createdAt: t.createdAt.toISOString() })),
        deliverables: delivs.map((d) => ({ id: d.id, title: d.title, note: d.note, status: d.status, authorId: d.authorId, createdAt: d.createdAt.toISOString() })),
      };
    },
  }),

  addProjectTask: defineAction({
    description: "Adds a task to a contract's KYVA WORKSPACE.",
    request: z.object({
      userId: z.number().int().positive(),
      contractId: z.number().int().positive(),
      title: z.string().trim().min(2).max(200),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1))[0];
      if (!c || (c.clientId !== args.userId && c.professionalId !== args.userId)) throw new Error("Contratación no encontrada.");
      await assertAccountActive(db, args.userId);
      const [t] = await db.insert(schema.projectTasks).values({ contractId: c.id, authorId: args.userId, title: args.title }).returning({ id: schema.projectTasks.id });
      const otherId = c.clientId === args.userId ? c.professionalId : c.clientId;
      await notifyUser(ctx, db, otherId, "workspace", `Nueva tarea en “${c.title}”: ${args.title}`, `contract:${c.id}`, { kind: "workspace", subject: "Novedades en tu espacio de trabajo en KYVA", bodyText: `Nueva tarea en “${c.title}”: ${args.title}` });
      ctx.invalidateQueries();
      return { id: t!.id };
    },
  }),

  toggleProjectTask: defineAction({
    description: "Marks a workspace task as done or pending.",
    request: z.object({
      userId: z.number().int().positive(),
      taskId: z.number().int().positive(),
      done: z.boolean(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const t = (await db.select().from(schema.projectTasks).where(eq(schema.projectTasks.id, args.taskId)).limit(1))[0];
      if (!t) throw new Error("Tarea no encontrada.");
      const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, t.contractId)).limit(1))[0];
      if (!c || (c.clientId !== args.userId && c.professionalId !== args.userId)) throw new Error("Contratación no encontrada.");
      await assertAccountActive(db, args.userId);
      await db.update(schema.projectTasks).set({ done: args.done }).where(eq(schema.projectTasks.id, t.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  addProjectDeliverable: defineAction({
    description: "Registers a deliverable in a contract's KYVA WORKSPACE (professional delivers, client approves or requests changes).",
    request: z.object({
      userId: z.number().int().positive(),
      contractId: z.number().int().positive(),
      title: z.string().trim().min(2).max(200),
      note: z.string().trim().max(600).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1))[0];
      if (!c || (c.clientId !== args.userId && c.professionalId !== args.userId)) throw new Error("Contratación no encontrada.");
      await assertAccountActive(db, args.userId);
      const [d] = await db
        .insert(schema.projectDeliverables)
        .values({ contractId: c.id, authorId: args.userId, title: args.title, note: args.note, status: "delivered" })
        .returning({ id: schema.projectDeliverables.id });
      const otherId = c.clientId === args.userId ? c.professionalId : c.clientId;
      await notifyUser(ctx, db, otherId, "workspace", `Nuevo entregable en “${c.title}”: ${args.title}. Revísalo en el espacio de trabajo.`, `contract:${c.id}`, { kind: "workspace", subject: "Novedades en tu espacio de trabajo en KYVA", bodyText: `Nuevo entregable en “${c.title}”: ${args.title}. Revísalo en el espacio de trabajo.` });
      ctx.invalidateQueries();
      return { id: d!.id };
    },
  }),

  setDeliverableStatus: defineAction({
    description: "Client approves a workspace deliverable or requests changes on it.",
    request: z.object({
      userId: z.number().int().positive(),
      deliverableId: z.number().int().positive(),
      status: z.enum(["approved", "changes_requested"]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const d = (await db.select().from(schema.projectDeliverables).where(eq(schema.projectDeliverables.id, args.deliverableId)).limit(1))[0];
      if (!d) throw new Error("Entregable no encontrado.");
      const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, d.contractId)).limit(1))[0];
      if (!c || c.clientId !== args.userId) throw new Error("Solo el cliente puede aprobar entregables.");
      await assertAccountActive(db, args.userId);
      await db.update(schema.projectDeliverables).set({ status: args.status, updatedAt: new Date() }).where(eq(schema.projectDeliverables.id, d.id));
      await notifyUser(ctx, db, c.professionalId, "workspace", args.status === "approved"
        ? `El cliente aprobó el entregable “${d.title}” de “${c.title}”.`
        : `El cliente pidió cambios en el entregable “${d.title}” de “${c.title}”.`, `contract:${c.id}`, { kind: "workspace", subject: "Novedades en tu espacio de trabajo en KYVA", bodyText: args.status === "approved"
        ? `El cliente aprobó el entregable “${d.title}” de “${c.title}”.`
        : `El cliente pidió cambios en el entregable “${d.title}” de “${c.title}”.` });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  // ---------- KYVA RESOLVE ----------

  createDispute: defineAction({
    description: "KYVA RESOLVE: opens a dispute case on a contract with reason and evidence; the contract moves to disputed and the other party is notified.",
    request: z.object({
      userId: z.number().int().positive(),
      contractId: z.number().int().positive(),
      reason: z.string().trim().min(10).max(1200),
      evidence: z.string().trim().max(1200).default(""),
    }),
    response: z.object({ id: z.number() }),
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1))[0];
      if (!c || (c.clientId !== args.userId && c.professionalId !== args.userId)) throw new Error("Contratación no encontrada.");
      await assertAccountActive(db, args.userId);
      if (!["paid", "in_progress", "delivered", "completed", "refund_requested"].includes(c.status)) {
        throw new Error("Esta contratación no admite una disputa en su estado actual.");
      }
      const openCases = await db.select().from(schema.disputes).where(eq(schema.disputes.contractId, c.id));
      if (openCases.some((d) => d.status === "open" || d.status === "in_review")) {
        throw new Error("Ya hay un caso KYVA RESOLVE abierto en esta contratación. KYVA lo está revisando; no hace falta abrir otro.");
      }
      const [d] = await db
        .insert(schema.disputes)
        .values({ contractId: c.id, reporterId: args.userId, reason: args.reason, evidence: args.evidence, contractStatusBefore: c.status, status: "open" })
        .returning({ id: schema.disputes.id });
      await db.update(schema.contracts).set({ status: "disputed", updatedAt: new Date() }).where(eq(schema.contracts.id, c.id));
      const otherId = c.clientId === args.userId ? c.professionalId : c.clientId;
      await notifyUser(ctx, db, otherId, "dispute", `Se abrió un caso KYVA RESOLVE en “${c.title}”. El equipo KYVA revisará los acuerdos y el historial.`, `contract:${c.id}`, { kind: "dispute", subject: "KYVA RESOLVE: novedades en tu caso", bodyText: `Se abrió un caso KYVA RESOLVE en “${c.title}”. El equipo KYVA revisará los acuerdos y el historial.` });
      const reporterU = (await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1))[0];
      await notifyKyvaForm(ctx, db, {
        form: "dispute",
        sourceId: d!.id,
        subject: `[KYVA] Disputa RESOLVE abierta en “${c.title}”`,
        bodyText: [
          "Se abrió un caso KYVA RESOLVE en una contratación.",
          "",
          `Contratación: ${c.title} (#${c.id})`,
          `Reportado por: ${reporterU?.name ?? ""} (${reporterU?.email ?? ""})`,
          "",
          "Motivo:",
          args.reason,
          "",
          "Evidencia:",
          args.evidence || "—",
        ].join("\n"),
        replyTo: reporterU?.email,
      });
      ctx.invalidateQueries();
      return { id: d!.id };
    },
  }),

  listDisputes: defineAction({
    description: "Lists the dispute cases on contracts where the user takes part, with their status and resolution.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      disputes: z.array(z.object({
        id: z.number(),
        contractId: z.number(),
        contractTitle: z.string(),
        reporterId: z.number(),
        mine: z.boolean(),
        reason: z.string(),
        evidence: z.string(),
        status: z.string(),
        resolution: z.string(),
        createdAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const myContracts = await db
        .select()
        .from(schema.contracts)
        .where(or(eq(schema.contracts.clientId, args.userId), eq(schema.contracts.professionalId, args.userId)));
      if (myContracts.length === 0) return { disputes: [] };
      const rows = await db
        .select()
        .from(schema.disputes)
        .where(inArray(schema.disputes.contractId, myContracts.map((c) => c.id)))
        .orderBy(desc(schema.disputes.id));
      return {
        disputes: rows.map((d) => ({
          id: d.id,
          contractId: d.contractId,
          contractTitle: myContracts.find((c) => c.id === d.contractId)?.title ?? "",
          reporterId: d.reporterId,
          mine: d.reporterId === args.userId,
          reason: d.reason,
          evidence: d.evidence,
          status: d.status,
          resolution: d.resolution,
          createdAt: d.createdAt.toISOString(),
        })),
      };
    },
  }),

  adminResolveDispute: defineAction({
    description: "KYVA ADMIN resolves a KYVA RESOLVE dispute case with a written resolution; both parties are notified. With refund: true the resolution routes the contract into the refund flow instead of moving money: status refund_requested, the full case emailed to Dilan, and the super admin decides. A completed contract can never be refunded (owner's rule): refund: true on one fails loudly instead of silently doing nothing.",
    request: z.object({
      adminId: z.number().int().positive(),
      disputeId: z.number().int().positive(),
      resolution: z.string().trim().min(5).max(1200),
      refund: z.boolean().optional(),
    }),
    response: okResponse,
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const d = (await db.select().from(schema.disputes).where(eq(schema.disputes.id, args.disputeId)).limit(1))[0];
      if (!d) throw new Error("Caso no encontrado.");
      await db.update(schema.disputes).set({ status: "resolved", resolution: args.resolution, updatedAt: new Date() }).where(eq(schema.disputes.id, d.id));
      const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, d.contractId)).limit(1))[0];
      if (c) {
        // A resolved case must UNBLOCK the contract: restore the exact
        // status the dispute interrupted (recorded when the case was
        // opened). Legacy cases without a recorded status fall back to
        // the state their own facts prove: delivered if it was marked
        // delivered, otherwise back in progress. A contract is never
        // left stranded in `disputed` after its case is resolved.
        if (c.status === "disputed") {
          const valid = ["pending_payment", "paid", "in_progress", "delivered", "completed", "refund_requested"];
          const restored = valid.includes(d.contractStatusBefore)
            ? (d.contractStatusBefore as typeof c.status)
            : c.deliveredAt
              ? "delivered"
              : "in_progress";
          await db.update(schema.contracts).set({ status: restored, updatedAt: new Date() }).where(eq(schema.contracts.id, c.id));
        }
        // The resolution IS a refund: the dispute ends, but the money
        // does NOT move on the admin's word — the contract enters the
        // refund flow (pending, full email to Dilan, super-admin
        // decision). Dispute resolution itself stays money-neutral.
        // QA E-2 / Dilan's rule (2026-12-08): a COMPLETED contract can
        // NEVER be refunded, by any path. The old code silently
        // skipped the refund routing for completed contracts and still
        // returned {ok:true} — a success that did nothing. Refuse
        // loudly instead, naming the state, so the admin resolves the
        // case without a refund (or escalates) instead of believing a
        // refund was routed.
        if (args.refund === true) {
          const fresh = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, c.id)).limit(1))[0];
          if (fresh && !["paid", "in_progress", "delivered"].includes(fresh.status)) {
            throw new Error(
              fresh.status === "completed"
                ? "Esta contratación ya está completada: un contrato completado no se puede reembolsar, ni siquiera desde KYVA RESOLVE. Resuelve el caso sin reembolso."
                : `Esta contratación está en estado ${fresh.status}: no hay ruta de reembolso desde KYVA RESOLVE para este estado. Resuelve el caso sin reembolso.`,
            );
          }
          if (fresh && ["paid", "in_progress", "delivered"].includes(fresh.status)) {
            await db
              .update(schema.contracts)
              .set({ status: "refund_requested", refundFromStatus: fresh.status, updatedAt: new Date() })
              .where(eq(schema.contracts.id, c.id));
            await openRefundRequest(ctx, db, fresh, d.reporterId, `Decisión de KYVA RESOLVE: ${args.resolution}`, "");
          }
        }
        await notifyUser(ctx, db, c.clientId, "dispute", `KYVA RESOLVE emitió una resolución en “${c.title}”: ${args.resolution}`, `contract:${c.id}`, { kind: "dispute", subject: "KYVA RESOLVE: novedades en tu caso", bodyText: `KYVA RESOLVE emitió una resolución en “${c.title}”: ${args.resolution}` });
        await notifyUser(ctx, db, c.professionalId, "dispute", `KYVA RESOLVE emitió una resolución en “${c.title}”: ${args.resolution}`, `contract:${c.id}`, { kind: "dispute", subject: "KYVA RESOLVE: novedades en tu caso", bodyText: `KYVA RESOLVE emitió una resolución en “${c.title}”: ${args.resolution}` });
      }
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: "admin",
        action: "dispute_resolved",
        targetType: "dispute",
        targetId: d.id,
        targetName: c?.title ?? `contrato #${d.contractId}`,
        detail: args.resolution,
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  // ---------- refunds (KYVA ADMIN resolution) ----------
  // The refund rule, stated publicly in the "clear rules" section and
  // enforced here: KYVA keeps its 5% commission ONLY on contracts that
  // are actually completed. When KYVA ADMIN approves a refund, the
  // charge is reversed IN FULL — the client gets 100% of the amount
  // back, the professional's 95% net is reversed and KYVA returns its
  // 5% commission too, because a refunded contract was never completed.
  // The payment row flips to refunded_test, so every total in the
  // platform (admin revenue, professional wallet, client history)
  // excludes it from that moment on: one ledger, no double counting.
  // When the refund is rejected, the contract returns to the exact
  // status it had before the request (refundFromStatus) and no money
  // moves. Both parties are always notified with the full breakdown.
  adminResolveRefund: defineAction({
    description: "The SUPER ADMIN (CEO, Dilan) approves or rejects a requested contract refund. Nobody else can decide a refund. Approval reverses the test payment (100% of what the client actually paid back, the 5% commission and the 95% professional net reversed, contract marked refunded; an unearned referral reward is reversed too); rejection restores the contract's previous status. Both parties are notified with the breakdown, and the decision is written to the refund request row and the audit log.",
    request: z.object({
      adminId: z.number().int().positive(),
      contractId: z.number().int().positive(),
      decision: z.enum(["approved", "rejected"]),
      note: z.string().trim().min(3).max(600),
    }),
    response: refundResolutionResponse,
    async handler(ctx, args): Promise<z.infer<typeof refundResolutionResponse>> {
      const db = ctx.db<typeof schema>();
      // Refunds are decided ONLY by the super admin (the CEO, Dilan):
      // a normal admin gets the same rejection as a stranger here.
      const admin = await assertSuperAdmin(db, args.adminId);
      const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1))[0];
      if (!c) throw new Error("Contratación no encontrada.");
      if (c.status !== "refund_requested") throw new Error("Esta contratación no tiene un reembolso en revisión.");
      const pendingReq = (
        await db
          .select()
          .from(schema.refundRequests)
          .where(and(eq(schema.refundRequests.contractId, c.id), eq(schema.refundRequests.status, "pending")))
          .orderBy(desc(schema.refundRequests.id))
          .limit(1)
      )[0];
      const money = (n: number) => `$${n.toLocaleString("es-MX")} MXN`;
      if (args.decision === "rejected") {
        const restore = (["paid", "in_progress", "delivered"] as const).includes(c.refundFromStatus as "paid" | "in_progress" | "delivered")
          ? (c.refundFromStatus as typeof c.status)
          : "paid";
        await db.batch([
          db.update(schema.contracts).set({ status: restore, refundFromStatus: "", updatedAt: new Date() }).where(eq(schema.contracts.id, c.id)),
          ...(pendingReq
            ? [
                db
                  .update(schema.refundRequests)
                  .set({ status: "rejected", decisionNote: args.note, decidedBy: admin.id, decidedAt: new Date(), updatedAt: new Date() })
                  .where(eq(schema.refundRequests.id, pendingReq.id)),
              ]
            : []),
        ]);
        await notifyUser(ctx, db, c.clientId, "payment", `KYVA revisó tu solicitud de reembolso de “${c.title}” y no procedió: ${args.note} La contratación continúa en su estado anterior y no se movió dinero. Si no estás de acuerdo, puedes abrir una disputa en KYVA RESOLVE.`, `contract:${c.id}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `KYVA revisó tu solicitud de reembolso de “${c.title}” y no procedió: ${args.note} La contratación continúa en su estado anterior y no se movió dinero. Si no estás de acuerdo, puedes abrir una disputa en KYVA RESOLVE.` });
        await notifyUser(ctx, db, c.professionalId, "payment", `KYVA revisó la solicitud de reembolso de “${c.title}” y no procedió: ${args.note} La contratación continúa sin cambios y tu liquidación se mantiene.`, `contract:${c.id}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `KYVA revisó la solicitud de reembolso de “${c.title}” y no procedió: ${args.note} La contratación continúa sin cambios y tu liquidación se mantiene.` });
              await logAdminAction(db, {
        actorId: admin.id,
        actorName: admin.name,
        actorRole: "super_admin",
        action: "refund_rejected",
        targetType: "contract",
        targetId: c.id,
        targetName: c.title,
        detail: args.note,
      });
        ctx.invalidateQueries();
        return { ok: true as const, decision: "rejected" as const, refundedAmount: 0, commissionReversed: 0, proNetReversed: 0 };
      }
      const pay = (
        await db
          .select()
          .from(schema.payments)
          .where(and(eq(schema.payments.contractId, c.id), eq(schema.payments.kind, "service"), eq(schema.payments.status, "confirmed_test")))
          .limit(1)
      )[0];
      if (!pay) throw new Error("No hay un pago confirmado que reembolsar en esta contratación.");
      const eff = pay.commissionMxn > 0 || pay.proNetMxn > 0
        ? { commission: pay.commissionMxn, proNet: pay.proNetMxn }
        : splitServicePayment(pay.amount);
      // The client gets back what they actually paid (amount minus the
      // KYVA-funded referral discount they never paid). The full
      // commission and the full professional net are still reversed,
      // so the $100 KYVA covered comes back to KYVA — Dilan never loses
      // it on a refund.
      const refundable = refundableAmount(pay);
      const discount = pay.referralDiscountMxn ?? 0;
      // One atomic write: the payment flips to refunded and the contract
      // to refunded. Every reader (admin revenue, wallets, histories)
      // totals only confirmed payments, so the reversal is reflected
      // everywhere at once and can never be applied twice — a second
      // resolution attempt fails the status check above.
      await db.batch([
        db.update(schema.payments).set({ status: "refunded_test" }).where(eq(schema.payments.id, pay.id)),
        // The escrow is cleared too (QA B-3): a refunded contract must
        // not keep escrowStatus "held", or deleteAccountPermanently
        // would later refuse to delete the account over money that was
        // already returned (same as refundHeldEscrowContract).
        db.update(schema.contracts).set({ status: "refunded", refundFromStatus: "", escrowStatus: "none", updatedAt: new Date() }).where(eq(schema.contracts.id, c.id)),
        // The settlement guarantee is reversed in the same atomic write:
        // a refunded contract leaves no live payout obligation behind.
        db.update(schema.payouts).set({ status: "reversed", updatedAt: new Date() }).where(eq(schema.payouts.paymentId, pay.id)),
        ...(pendingReq
          ? [
              db
                .update(schema.refundRequests)
                .set({ status: "approved", decisionNote: args.note, decidedBy: admin.id, decidedAt: new Date(), updatedAt: new Date() })
                .where(eq(schema.refundRequests.id, pendingReq.id)),
            ]
          : []),
      ]);
      // If this was the client's only completed hire, the referral
      // reward ($100 each side) was unearned and is reversed.
      await maybeReverseReferralReward(db, c.clientId, ctx);
      await notifyUser(ctx, db, c.clientId, "payment", `Reembolso aprobado y ejecutado (entorno de pruebas) en “${c.title}”: se te devolvió el 100% de lo que pagaste, ${money(refundable)}, a tu método de pago original. Comprobante ${pay.reference}. KYVA no retuvo comisión en este reembolso porque la contratación no se completó.${discount > 0 ? ` Tu descuento de referido de ${money(discount)} no se devuelve: lo cubrió KYVA y nunca lo pagaste.` : ""} Motivo registrado: ${args.note}`, `contract:${c.id}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Reembolso aprobado y ejecutado (entorno de pruebas) en “${c.title}”: se te devolvió el 100% de lo que pagaste, ${money(refundable)}, a tu método de pago original. Comprobante ${pay.reference}. KYVA no retuvo comisión en este reembolso porque la contratación no se completó.${discount > 0 ? ` Tu descuento de referido de ${money(discount)} no se devuelve: lo cubrió KYVA y nunca lo pagaste.` : ""} Motivo registrado: ${args.note}` });
      await notifyUser(ctx, db, c.professionalId, "payment", `Reembolso ejecutado (entorno de pruebas) en “${c.title}”: se devolvieron ${money(refundable)} al cliente y se revirtió tu liquidación neta de ${money(eff.proNet)} (95%); la comisión KYVA de ${money(eff.commission)} (5%) también se devolvió, porque KYVA solo conserva su comisión en contrataciones completadas. Motivo registrado: ${args.note}`, `contract:${c.id}`, { kind: "payment", subject: "KYVA PAY: hay novedades sobre tu pago", bodyText: `Reembolso ejecutado (entorno de pruebas) en “${c.title}”: se devolvieron ${money(refundable)} al cliente y se revirtió tu liquidación neta de ${money(eff.proNet)} (95%); la comisión KYVA de ${money(eff.commission)} (5%) también se devolvió, porque KYVA solo conserva su comisión en contrataciones completadas. Motivo registrado: ${args.note}` });
            await logAdminAction(db, {
        actorId: admin.id,
        actorName: admin.name,
        actorRole: "super_admin",
        action: "refund_approved",
        targetType: "contract",
        targetId: c.id,
        targetName: c.title,
        detail: `Reembolso de ${money(refundable)} ejecutado (cargo ${money(pay.amount)}${discount > 0 ? `, descuento de referido ${money(discount)}` : ""}): comisión ${money(eff.commission)} y neto ${money(eff.proNet)} revertidos. Motivo: ${args.note}`,
      });
      ctx.invalidateQueries();
      return { ok: true as const, decision: "approved" as const, refundedAmount: refundable, commissionReversed: eff.commission, proNetReversed: eff.proNet };
    },
  }),

  // ---------- KYVA SUPPORT: sponsorships, collaborations, donations ----------

  supportInfo: defineAction({
    description: "Public support wall: the sponsorship tiers with their monthly prices, the active sponsors KYVA ADMIN has approved, recent public donors, and real transparency totals (donations received, active sponsors and collaborators).",
    request: z.object({}),
    response: z.object({
      tiers: z.array(z.object({ id: z.string(), priceMxn: z.number() })),
      sponsors: z.array(
        z.object({ id: z.number(), name: z.string(), organization: z.string(), tier: z.string() }),
      ),
      donors: z.array(z.object({ name: z.string(), amountMxn: z.number() })),
      totals: z.object({
        donationsTotalMxn: z.number(),
        donationsCount: z.number(),
        activeSponsors: z.number(),
        activeCollaborators: z.number(),
      }),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.supportEntries)
        .orderBy(desc(schema.supportEntries.id));
      const sponsors = rows.filter((r) => r.kind === "sponsorship" && r.status === "active");
      const donations = rows.filter((r) => r.kind === "donation" && r.status === "completed");
      return {
        tiers: Object.entries(SPONSOR_TIERS).map(([id, priceMxn]) => ({ id, priceMxn })),
        sponsors: sponsors.map((r) => ({
          id: r.id,
          name: r.name,
          organization: r.organization,
          tier: r.tier,
        })),
        donors: donations
          .filter((r) => r.donorPublic)
          .slice(0, 12)
          .map((r) => ({ name: r.name, amountMxn: r.amountMxn })),
        totals: {
          donationsTotalMxn: donations.reduce((s, r) => s + r.amountMxn, 0),
          donationsCount: donations.length,
          activeSponsors: sponsors.length,
          activeCollaborators: rows.filter(
            (r) => r.kind === "collaboration" && r.status === "active",
          ).length,
        },
      };
    },
  }),

  submitBanAppeal: defineAction({
    description: "PUBLIC ban (veto) appeal — no session: the account was deleted permanently, so the person appeals from this public form with the same anti-spam wall as Contáctanos (honeypot, form timing trap, one-time arithmetic CAPTCHA consumed by the attempt, per-email + global rate limits) and up to 3 evidence images (same JPG/PNG/WebP magic-byte validation, unguessable 128-bit blob keys). The appeal is linked to its banned_identities row by the email hash when one matches, and lands in the SAME queue KYVA ADMIN and the súper admin resolve. Approving lifts the veto so the person can register again; the deleted account is never restored.",
    request: z.object({
      username: z.string().trim().max(80).default(""),
      email: z.string().trim().max(160).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Correo electrónico no válido."),
      fullName: z.string().trim().min(2).max(120),
      reason: z.string().trim().min(10).max(3000),
      evidence: z.array(z.object({
        dataBase64: z.string().min(100).max(8_000_000),
        mimeType: z.string().max(40),
      })).max(3).default([]),
      challengeToken: z.string().trim().min(10).max(200),
      challengeAnswer: z.string().trim().min(1).max(8),
      website: z.string().max(200).default(""),
      formElapsedMs: z.number().int().min(0).max(3_600_000).optional().default(0),
    }),
    response: z.object({ appealId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const genericFail = "No pudimos enviar tu apelación. Recarga la página e inténtalo de nuevo.";
      const email = args.email.toLowerCase();
      if (args.website.trim() !== "") {
        await logSecurityEvent(db, email, "honeypot");
        throw new Error(genericFail);
      }
      if (args.formElapsedMs > 0 && args.formElapsedMs < 1500) {
        await logSecurityEvent(db, email, "honeypot");
        throw new Error(genericFail);
      }
      const tokenHash = await sha256Hex(args.challengeToken);
      const found = await db
        .select()
        .from(schema.contactChallenges)
        .where(eq(schema.contactChallenges.tokenHash, tokenHash))
        .limit(1);
      const challenge = found[0];
      if (!challenge || challenge.usedAt || challenge.expiresAt.getTime() < Date.now()) {
        throw new Error("La verificación anti-spam venció. Pide un reto nuevo e inténtalo de nuevo.");
      }
      await db
        .update(schema.contactChallenges)
        .set({ usedAt: new Date() })
        .where(eq(schema.contactChallenges.id, challenge.id));
      const presented = await sha256Hex(args.challengeAnswer.replace(/\s+/g, ""));
      if (!safeEqual(presented, challenge.answerHash)) {
        throw new Error("La respuesta de la verificación anti-spam no es correcta. Pide un reto nuevo e inténtalo de nuevo.");
      }
      await enforceRateLimit(db, `email:${email}`, "ban_appeal_submit", 5, 60);
      await enforceRateLimit(db, "global:ban_appeal", "ban_appeal_submit", 60, 60);
      const emailHash = await hashBanIdentifier(email);
      const existingPending = await db
        .select()
        .from(schema.suspensionAppeals)
        .where(and(eq(schema.suspensionAppeals.kind, "ban"), eq(schema.suspensionAppeals.emailHash, emailHash), eq(schema.suspensionAppeals.status, "pending")));
      if (existingPending.length > 0) {
        throw new Error("Ya tienes una apelación de veto en revisión: KYVA ADMIN la está revisando y te avisará con la decisión.");
      }
      const keys: string[] = [];
      for (const ev of args.evidence) {
        const bytes = decodeImageUpload(ev.dataBase64, ev.mimeType);
        const key = unguessableBlobKey("ban-appeal-evidence", 0, "evidence");
        await ctx.blobs.put(key, bytes, { contentType: ev.mimeType });
        keys.push(key);
      }
      const banned = await findBannedIdentity(db, { email });
      const [a] = await db
        .insert(schema.suspensionAppeals)
        .values({
          userId: null,
          kind: "ban",
          bannedIdentityId: banned?.id ?? undefined,
          contactUsername: args.username.trim(),
          contactName: args.fullName.trim(),
          contactEmail: email,
          emailHash,
          status: "pending",
          appealText: args.reason.trim(),
          evidenceBlobKeys: JSON.stringify(keys),
        })
        .returning({ id: schema.suspensionAppeals.id });
      const admins = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin"));
      for (const ad of admins) {
        await notify(db, ad.id, "appeal", `Nueva apelación de VETO de ${args.fullName.trim()} (${email}). Revísala en KYVA ADMIN → Apelaciones.`, "admin");
      }
      ctx.invalidateQueries();
      return { appealId: a!.id };
    },
  }),

  submitSupport: defineAction({
    description: "The public door for backing KYVA: a sponsorship or collaboration inquiry (KYVA ADMIN reviews it before anything is published) or a voluntary one-time donation recorded at once through KYVA PAY in clearly labeled test mode. Honeypot-guarded and rate-limited.",
    request: z.object({
      kind: z.enum(["sponsorship", "collaboration", "donation"]),
      name: z.string().trim().min(2).max(120),
      email: z
        .string()
        .trim()
        .max(160)
        .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Correo electrónico no válido."),
      organization: z.string().trim().max(120).default(""),
      tier: z.enum(["aliado", "impulsor", "principal", "none"]).default("none"),
      amountMxn: z.number().int().min(0).max(1000000).default(0),
      message: z.string().trim().max(1500).default(""),
      donorPublic: z.boolean().default(true),
      website: z.string().max(200).default(""), // honeypot: people never fill this
    }),
    response: supportSubmitResponse,
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args): Promise<z.infer<typeof supportSubmitResponse>> {
      const db = ctx.db<typeof schema>();
      if (args.website.trim() !== "") {
        await db
          .insert(schema.securityEvents)
          .values({ email: args.email.toLowerCase(), kind: "honeypot" });
        throw new Error("No pudimos registrar tu solicitud. Inténtalo de nuevo.");
      }
      await enforceRateLimit(db, `email:${args.email.toLowerCase()}`, "support_submit", 5, 60);
      await enforceRateLimit(db, "global:support", "support_submit", 120, 60);

      let tier: "" | "aliado" | "impulsor" | "principal" = "";
      let amountMxn = 0;
      let status: "pending" | "completed" = "pending";
      let reference = "";
      if (args.kind === "sponsorship") {
        if (args.tier !== "aliado" && args.tier !== "impulsor" && args.tier !== "principal") {
          throw new Error("Elige un nivel de patrocinio.");
        }
        tier = args.tier;
        amountMxn = SPONSOR_TIERS[args.tier] ?? 0;
      } else if (args.kind === "donation") {
        if (args.amountMxn < 10) throw new Error("El monto mínimo de una donación es $10 MXN.");
        amountMxn = args.amountMxn;
        status = "completed";
        reference = ref("KYVA-DONATE");
      }

      await db.insert(schema.supportEntries).values({
        kind: args.kind,
        name: args.name,
        email: args.email,
        organization: args.organization,
        tier,
        amountMxn,
        message: args.message,
        donorPublic: args.donorPublic,
        status,
        reference,
      });

      const admins = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.accountType, "admin"));
      const note =
        args.kind === "donation"
          ? `Nueva donación voluntaria de ${amountMxn.toLocaleString("es-MX")} MXN de ${args.name} (KYVA PAY, modo de pruebas, comprobante ${reference}).`
          : args.kind === "sponsorship"
            ? `Nueva solicitud de patrocinio (${tier}, ${amountMxn.toLocaleString("es-MX")} MXN/mes): ${args.name}${args.organization ? ` · ${args.organization}` : ""}. Revísala en KYVA ADMIN → Patrocinios y colaboraciones.`
            : `Nueva propuesta de colaboración de ${args.name}${args.organization ? ` · ${args.organization}` : ""}. Revísala en KYVA ADMIN → Patrocinios y colaboraciones.`;
      for (const a of admins) await notify(db, a.id, "support", note, "admin");
      await notifyKyvaForm(ctx, db, {
        form: "support",
        sourceId: 0,
        subject: args.kind === "donation"
          ? `[KYVA] Donación voluntaria de ${moneyFmt(amountMxn)} de ${args.name}`
          : args.kind === "sponsorship"
            ? `[KYVA] Solicitud de patrocinio (${tier}, ${moneyFmt(amountMxn)}/mes): ${args.name}`
            : `[KYVA] Propuesta de colaboración de ${args.name}`,
        bodyText: [
          args.kind === "donation"
            ? "Se registró una donación voluntaria en KYVA AGENCY."
            : args.kind === "sponsorship"
              ? "Llegó una solicitud de patrocinio para KYVA AGENCY."
              : "Llegó una propuesta de colaboración para KYVA AGENCY.",
          "",
          `Nombre: ${args.name}`,
          `Correo: ${args.email}`,
          `Organización: ${args.organization || "—"}`,
          args.kind === "sponsorship" ? `Nivel: ${tier} · ${moneyFmt(amountMxn)}/mes` : "",
          args.kind === "donation" ? `Monto: ${moneyFmt(amountMxn)} · Comprobante: ${reference} · Mostrar en el muro: ${args.donorPublic ? "sí" : "no"}` : "",
          "",
          "Mensaje:",
          args.message || "—",
        ].filter((l) => l !== "").join("\n"),
        replyTo: args.email,
      });
      // Confirmation to the PERSON who wrote (best-effort, never
      // blocking the submission): what was received and what happens
      // next. Unregistered recipient.
      await bestEffort("submitSupport requester confirmation", () =>
        sendUserEmailToAddress(ctx, db, {
          to: args.email,
          name: args.name,
          kind: "support_confirmation",
          sourceId: 0,
          subject: args.kind === "donation"
            ? "Gracias por tu donación a KYVA AGENCY"
            : args.kind === "sponsorship"
              ? "Recibimos tu solicitud de patrocinio en KYVA"
              : "Recibimos tu propuesta de colaboración en KYVA",
          bodyText: args.kind === "donation"
            ? `Gracias por tu donación voluntaria de ${moneyFmt(amountMxn)} a KYVA AGENCY.\n\nComprobante: ${reference}\n${args.donorPublic ? "Tu nombre aparecerá en el muro de donantes." : "Pediste no aparecer en el muro de donantes: tu donación queda anónima."}\n\nGracias por ayudar a que KYVA siga creciendo.`
            : args.kind === "sponsorship"
              ? `Recibimos tu solicitud de patrocinio (${tier}, ${moneyFmt(amountMxn)}/mes) en KYVA AGENCY.\n\nEl equipo de KYVA la revisará y te responderá a este mismo correo. Gracias por querer impulsar KYVA.`
              : `Recibimos tu propuesta de colaboración en KYVA AGENCY.\n\nEl equipo de KYVA la revisará y te responderá a este mismo correo. Gracias por escribirnos.`,
          subjectEn: args.kind === "donation"
            ? "Thank you for your donation to KYVA AGENCY"
            : args.kind === "sponsorship"
              ? "We received your sponsorship request at KYVA"
              : "We received your collaboration proposal at KYVA",
          bodyTextEn: args.kind === "donation"
            ? `Thank you for your voluntary donation of ${moneyFmt(amountMxn)} to KYVA AGENCY.\n\nReceipt: ${reference}\n${args.donorPublic ? "Your name will appear on the donors wall." : "You asked not to appear on the donors wall: your donation stays anonymous."}\n\nThank you for helping KYVA keep growing.`
            : args.kind === "sponsorship"
              ? `We received your sponsorship request (${tier}, ${moneyFmt(amountMxn)}/month) at KYVA AGENCY.\n\nThe KYVA team will review it and reply to this same email address. Thank you for wanting to support KYVA.`
              : `We received your collaboration proposal at KYVA AGENCY.\n\nThe KYVA team will review it and reply to this same email address. Thank you for writing to us.`,
        }),
      );
      ctx.invalidateQueries();
      return { ok: true as const, reference, status };
    },
  }),

  // ---------- CONTACT US: public form + anti-spam challenge + admin inbox ----------

  getContactChallenge: defineAction({
    description: "Issues a one-time anti-spam challenge (CAPTCHA) for the public contact form: a small arithmetic question whose token and answer are stored only as SHA-256 hashes server-side. The challenge expires in 10 minutes and is consumed by the first submission attempt.",
    request: z.object({}),
    response: z.object({
      token: z.string(),
      a: z.number(),
      op: z.string(),
      b: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      await enforceRateLimit(db, "global:contact", "contact_challenge", 300, 60);
      // Opportunistic cleanup: expired challenges never accumulate.
      await db
        .delete(schema.contactChallenges)
        .where(lt(schema.contactChallenges.expiresAt, new Date()));
      const ops = ["+", "-", "×"] as const;
      const op = ops[randomIntInclusive(0, 2)] ?? "+";
      let a = randomIntInclusive(2, 9);
      let b = randomIntInclusive(2, 9);
      if (op === "-" && b > a) {
        const tmp = a;
        a = b;
        b = tmp;
      }
      if (op === "×") {
        a = randomIntInclusive(2, 6);
        b = randomIntInclusive(2, 5);
      }
      const answer = op === "+" ? a + b : op === "-" ? a - b : a * b;
      const token = randomToken(24);
      await db.insert(schema.contactChallenges).values({
        tokenHash: await sha256Hex(token),
        answerHash: await sha256Hex(String(answer)),
        expiresAt: new Date(Date.now() + 10 * 60_000),
      });
      return { token, a, op, b };
    },
  }),

  submitContactMessage: defineAction({
    description: "Receives a message from the public «Contáctanos» form. Anti-spam wall: honeypot field, form timing trap, a one-time server-issued arithmetic CAPTCHA (consumed by the first attempt), and per-email + global rate limits. The message is stored first, then emailed via Resend to KYVA's dedicated contact mailbox (reply-to = the sender), and every KYVA ADMIN account is notified in-app; the response reports whether the email actually went out.",
    request: z.object({
      name: z.string().trim().min(2).max(120),
      email: z
        .string()
        .trim()
        .max(160)
        .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Correo electrónico no válido."),
      subject: z.enum(["general", "soporte", "ventas", "prensa", "otro"]).default("general"),
      message: z.string().trim().min(10).max(3000),
      challengeToken: z.string().trim().min(10).max(200),
      challengeAnswer: z.string().trim().min(1).max(8),
      website: z.string().max(200).default(""), // honeypot: people never fill this
      formElapsedMs: z.number().int().min(0).max(3_600_000).optional().default(0),
    }),
    response: contactSubmitResponse,
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args): Promise<z.infer<typeof contactSubmitResponse>> {
      const db = ctx.db<typeof schema>();
      const genericFail = "No pudimos enviar tu mensaje. Recarga la página e inténtalo de nuevo.";
      if (args.website.trim() !== "") {
        await logSecurityEvent(db, args.email.toLowerCase(), "honeypot");
        throw new Error(genericFail);
      }
      // Timing trap (same rule as registration): a form "filled" in
      // under 1.5 s was not filled by a person. 0 = not reported by
      // the client, allowed so direct API calls still work.
      if (args.formElapsedMs > 0 && args.formElapsedMs < 1500) {
        await logSecurityEvent(db, args.email.toLowerCase(), "honeypot");
        throw new Error(genericFail);
      }
      // CAPTCHA: the challenge is consumed by THIS attempt either way,
      // so a wrong answer can never be retried against the same token.
      const tokenHash = await sha256Hex(args.challengeToken);
      const found = await db
        .select()
        .from(schema.contactChallenges)
        .where(eq(schema.contactChallenges.tokenHash, tokenHash))
        .limit(1);
      const challenge = found[0];
      if (!challenge || challenge.usedAt || challenge.expiresAt.getTime() < Date.now()) {
        throw new Error("La verificación anti-spam venció. Pide un reto nuevo e inténtalo de nuevo.");
      }
      await db
        .update(schema.contactChallenges)
        .set({ usedAt: new Date() })
        .where(eq(schema.contactChallenges.id, challenge.id));
      const presented = await sha256Hex(args.challengeAnswer.replace(/\s+/g, ""));
      if (!safeEqual(presented, challenge.answerHash)) {
        throw new Error("La respuesta de la verificación anti-spam no es correcta. Pide un reto nuevo e inténtalo de nuevo.");
      }
      await enforceRateLimit(db, `email:${args.email.toLowerCase()}`, "contact_submit", 5, 60);
      await enforceRateLimit(db, "global:contact", "contact_submit", 60, 60);

      const inserted = await db
        .insert(schema.contactMessages)
        .values({
          name: args.name,
          email: args.email,
          subject: args.subject,
          message: args.message,
          deliveryStatus: "queued",
        })
        .returning({ id: schema.contactMessages.id });
      const rowId = inserted[0]?.id ?? 0;
      // One send per recipient (KYVA mailbox + CEO copy), each with
      // its own recorded delivery state; the contact row keeps the KYVA
      // mailbox state, exactly as before.
      const label0 = CONTACT_SUBJECT_LABELS[args.subject] ?? "Consulta general";
      const deliveries = await notifyKyvaForm(ctx, db, {
        form: "contact",
        sourceId: rowId,
        subject: `[KYVA Contacto] ${label0} — ${args.name}`,
        bodyText: [
          "Nuevo mensaje desde el formulario de contacto de KYVA AGENCY.",
          "",
          `Nombre: ${args.name}`,
          `Correo: ${args.email}`,
          `Tema: ${label0}`,
          "",
          "Mensaje:",
          args.message,
          "",
          "—",
          "Para responder, usa «Responder» en este correo: la respuesta va directa al correo de la persona que escribió.",
        ].join("\n"),
        replyTo: args.email,
      });
      const delivery = deliveries.kyva;
      if (rowId > 0 && delivery !== "queued") {
        await db
          .update(schema.contactMessages)
          .set({ deliveryStatus: delivery })
          .where(eq(schema.contactMessages.id, rowId));
      }
      const admins = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.accountType, "admin"));
      const label = CONTACT_SUBJECT_LABELS[args.subject] ?? "Consulta general";
      for (const a of admins) {
        await notify(
          db,
          a.id,
          "contact",
          delivery === "sent"
            ? `Nuevo mensaje de contacto (${label}) de ${args.name}: ya se envió al buzón de contacto. Léelo completo en KYVA ADMIN → Mensajes de contacto.`
            : `Nuevo mensaje de contacto (${label}) de ${args.name}: quedó guardado en KYVA ADMIN → Mensajes de contacto (el aviso por correo está ${delivery === "failed" ? "en reintento pendiente" : "en cola"}).`,
        );
      }
      // Confirmation to the VISITOR (best-effort, never blocking the
      // submission): we received their message and will answer at the
      // email they typed. Unregistered recipient.
      await bestEffort("submitContactMessage visitor confirmation", () =>
        sendUserEmailToAddress(ctx, db, {
          to: args.email,
          name: args.name,
          kind: "contact_confirmation",
          sourceId: rowId,
          subject: "Recibimos tu mensaje en KYVA AGENCY",
          bodyText: `Recibimos tu mensaje en KYVA AGENCY.\n\nTema: ${label0}\nTu mensaje: “${args.message}”\n\nEl equipo de KYVA te responderá a este mismo correo. Gracias por escribirnos.`,
          subjectEn: "We received your message at KYVA AGENCY",
          bodyTextEn: `We received your message at KYVA AGENCY.\n\nTopic: ${label0}\nYour message: "${args.message}"\n\nThe KYVA team will reply to this same email address. Thank you for writing to us.`,
        }),
      );
      ctx.invalidateQueries();
      return { ok: true as const, delivered: delivery === "sent" };
    },
  }),

  adminContact: defineAction({
    description: "KYVA ADMIN: the contact inbox — the dedicated contact mailbox destination (changeable), whether automatic email (Resend) is configured, delivery totals, and the latest contact-form messages with their delivery status. Admin accounts only.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({
      destinationEmail: z.string(),
      destinationIsDefault: z.boolean(),
      emailConfigured: z.boolean(),
      totals: z.object({
        total: z.number(),
        sent: z.number(),
        queued: z.number(),
        failed: z.number(),
      }),
      messages: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          email: z.string(),
          subject: z.string(),
          message: z.string(),
          deliveryStatus: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, args.adminId))
        .limit(1);
      if (!admin[0] || admin[0].accountType !== "admin")
        throw new Error("Acceso restringido a KYVA ADMIN.");
      const cfg = await resendConfig(ctx, db);
      const savedDestination = (await getSetting(db, "contact_email")).trim();
      const rows = await db
        .select()
        .from(schema.contactMessages)
        .orderBy(desc(schema.contactMessages.id))
        .limit(100);
      return {
        destinationEmail: savedDestination !== "" ? savedDestination : CONTACT_EMAIL_DEFAULT,
        destinationIsDefault: savedDestination === "",
        emailConfigured: cfg.configured,
        totals: {
          total: rows.length,
          sent: rows.filter((r) => r.deliveryStatus === "sent").length,
          queued: rows.filter((r) => r.deliveryStatus === "queued").length,
          failed: rows.filter((r) => r.deliveryStatus === "failed").length,
        },
        messages: rows.map((r) => ({
          id: r.id,
          name: r.name,
          email: r.email,
          subject: r.subject,
          message: r.message,
          deliveryStatus: r.deliveryStatus,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  }),

  adminSetContactEmail: defineAction({
    description: "KYVA ADMIN: changes the mailbox that receives the public contact form's messages (stored in app_settings). An empty value restores the owner's dedicated default address. Admin accounts only.",
    request: z.object({
      adminId: z.number().int().positive(),
      email: z.string().trim().max(160).default(""),
    }),
    response: z.object({ ok: z.literal(true), destinationEmail: z.string() }),
    async handler(ctx, args): Promise<{ ok: true; destinationEmail: string }> {
      const db = ctx.db<typeof schema>();
      const admin = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, args.adminId))
        .limit(1);
      if (!admin[0] || admin[0].accountType !== "admin")
        throw new Error("Acceso restringido a KYVA ADMIN.");
      const email = args.email.trim();
      if (email !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error("Ese correo no es válido. Escribe la dirección completa del buzón de contacto.");
      }
      await setSetting(db, "contact_email", email);
      await notify(
        db,
        args.adminId,
        "security",
        email === ""
          ? `El buzón del formulario de contacto volvió a la dirección dedicada de KYVA (${CONTACT_EMAIL_DEFAULT}).`
          : `El buzón del formulario de contacto ahora es ${email}: solo recibe mensajes de ese formulario.`,
      );
      ctx.invalidateQueries();
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: "admin",
        action: "contact_email_changed",
        targetType: "app_setting",
        targetId: 0,
        targetName: "contact_email",
        detail: email === "" ? `Buzón de contacto restaurado al predeterminado (${CONTACT_EMAIL_DEFAULT}).` : `Buzón de contacto cambiado a ${email}.`,
      });
      return { ok: true as const, destinationEmail: email !== "" ? email : CONTACT_EMAIL_DEFAULT };
    },
  }),

  adminRetryContactDelivery: defineAction({
    description: "KYVA ADMIN: re-sends every contact message still queued or failed (up to 50, oldest first) to the contact mailbox through Resend and records each new delivery status. Admin accounts only.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({
      ok: z.literal(true),
      attempted: z.number(),
      sent: z.number(),
    }),
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args): Promise<{ ok: true; attempted: number; sent: number }> {
      const db = ctx.db<typeof schema>();
      const admin = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, args.adminId))
        .limit(1);
      if (!admin[0] || admin[0].accountType !== "admin")
        throw new Error("Acceso restringido a KYVA ADMIN.");
      const pending = await db
        .select()
        .from(schema.contactMessages)
        .where(
          or(
            eq(schema.contactMessages.deliveryStatus, "queued"),
            eq(schema.contactMessages.deliveryStatus, "failed"),
          ),
        )
        .orderBy(schema.contactMessages.id)
        .limit(50);
      let sent = 0;
      for (const row of pending) {
        const delivery = await sendContactEmail(ctx, db, {
          name: row.name,
          email: row.email,
          subject: row.subject,
          message: row.message,
        });
        if (delivery !== row.deliveryStatus) {
          await db
            .update(schema.contactMessages)
            .set({ deliveryStatus: delivery })
            .where(eq(schema.contactMessages.id, row.id));
        }
        if (delivery === "sent") sent++;
      }
      // The CEO copies of contact messages live in the form-email
      // table; retry them too, so one button re-sends both recipients.
      const ceoPending = await db
        .select()
        .from(schema.formSubmissionEmails)
        .where(
          and(
            eq(schema.formSubmissionEmails.form, "contact"),
            eq(schema.formSubmissionEmails.recipientRole, "ceo"),
            or(
              eq(schema.formSubmissionEmails.status, "queued"),
              eq(schema.formSubmissionEmails.status, "failed"),
            ),
          ),
        )
        .orderBy(schema.formSubmissionEmails.id)
        .limit(50);
      for (const row of ceoPending) {
        if (await retryFormEmailRow(ctx, db, row)) sent++;
      }
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: "admin",
        action: "contact_retry",
        targetType: "contact_messages",
        targetId: 0,
        targetName: "Mensajes de contacto",
        detail: `Reenvío de mensajes de contacto: ${sent} de ${pending.length + ceoPending.length} pendientes llegaron.`,
      });
      ctx.invalidateQueries();
      return { ok: true as const, attempted: pending.length, sent };
    },
  }),

  adminFormEmails: defineAction({
    description: "KYVA ADMIN: every form-submission email (one row per recipient) with its delivery state — which forms reached the KYVA mailbox, which reached the CEO's copy, which are queued or failed — plus totals and the two destinations. The free-plan sender can only deliver to the Resend account owner's address until a domain is verified, so the KYVA-mailbox rows are expected to stay queued/failed until then. Admin accounts only.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({
      kyvaEmail: z.string(),
      ceoEmail: z.string(),
      emailConfigured: z.boolean(),
      totals: z.object({
        total: z.number(),
        sent: z.number(),
        queued: z.number(),
        failed: z.number(),
      }),
      rows: z.array(
        z.object({
          id: z.number(),
          form: z.string(),
          sourceId: z.number(),
          subject: z.string(),
          recipientRole: z.string(),
          recipientEmail: z.string(),
          status: z.string(),
          error: z.string(),
          attempts: z.number(),
          createdAt: z.string(),
        }),
      ),
    }),
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const cfg = await resendConfig(ctx, db);
      const rows = await db.select().from(schema.formSubmissionEmails).orderBy(desc(schema.formSubmissionEmails.id)).limit(100);
      return {
        kyvaEmail: await contactDestination(db),
        ceoEmail: CEO_COPY_EMAIL,
        emailConfigured: cfg.configured,
        totals: {
          total: rows.length,
          sent: rows.filter((r) => r.status === "sent").length,
          queued: rows.filter((r) => r.status === "queued").length,
          failed: rows.filter((r) => r.status === "failed").length,
        },
        rows: rows.map((r) => ({
          id: r.id,
          form: r.form,
          sourceId: r.sourceId,
          subject: r.subject,
          recipientRole: r.recipientRole,
          recipientEmail: r.recipientEmail,
          status: r.status,
          error: r.error,
          attempts: r.attempts,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  }),

  adminRetryFormEmails: defineAction({
    description: "KYVA ADMIN: re-sends every form-submission email still queued or failed (up to 50, oldest first), one recipient at a time, and records each new delivery state. Use after verifying a domain in Resend, when the KYVA-mailbox copies finally become deliverable. Admin accounts only.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({
      ok: z.literal(true),
      attempted: z.number(),
      sent: z.number(),
    }),
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args): Promise<{ ok: true; attempted: number; sent: number }> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const pending = await db
        .select()
        .from(schema.formSubmissionEmails)
        .where(
          or(
            eq(schema.formSubmissionEmails.status, "queued"),
            eq(schema.formSubmissionEmails.status, "failed"),
          ),
        )
        .orderBy(schema.formSubmissionEmails.id)
        .limit(50);
      let sent = 0;
      for (const row of pending) {
        if (await retryFormEmailRow(ctx, db, row)) sent++;
      }
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: "admin",
        action: "form_emails_retry",
        targetType: "form_submission_emails",
        targetId: 0,
        targetName: "Avisos por correo",
        detail: `Reenvío de avisos por correo: ${sent} de ${pending.length} pendientes llegaron.`,
      });
      ctx.invalidateQueries();
      return { ok: true as const, attempted: pending.length, sent };
    },
  }),

  adminListUserEmails: defineAction({
    description: "KYVA ADMIN: every transparency email sent to users (one row per event + recipient) with its delivery state — which users were told about their proposals, contracts, payments, memberships and bookings by email, which are queued or failed — plus totals. The free-plan sender can only deliver to the Resend account owner's address until a domain is verified, so most rows are expected to stay queued/failed until then. Admin accounts only.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({
      emailConfigured: z.boolean(),
      totals: z.object({
        total: z.number(),
        sent: z.number(),
        queued: z.number(),
        failed: z.number(),
      }),
      rows: z.array(
        z.object({
          id: z.number(),
          userId: z.number(),
          kind: z.string(),
          sourceId: z.number(),
          recipientEmail: z.string(),
          subject: z.string(),
          status: z.string(),
          error: z.string(),
          attempts: z.number(),
          createdAt: z.string(),
        }),
      ),
    }),
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const cfg = await resendConfig(ctx, db);
      const rows = await db.select().from(schema.userEmails).orderBy(desc(schema.userEmails.id)).limit(100);
      return {
        emailConfigured: cfg.configured,
        totals: {
          total: rows.length,
          sent: rows.filter((r) => r.status === "sent").length,
          queued: rows.filter((r) => r.status === "queued").length,
          failed: rows.filter((r) => r.status === "failed").length,
        },
        rows: rows.map((r) => ({
          id: r.id,
          userId: r.userId,
          kind: r.kind,
          sourceId: r.sourceId,
          recipientEmail: r.recipientEmail,
          subject: r.subject,
          status: r.status,
          error: r.error,
          attempts: r.attempts,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  }),

  adminRetryUserEmails: defineAction({
    description: "KYVA ADMIN: re-sends every transparency email to users still queued or failed (up to 50, oldest first), one recipient at a time, and records each new delivery state. Use after verifying a domain in Resend, when the user copies finally become deliverable. Admin accounts only.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({
      ok: z.literal(true),
      attempted: z.number(),
      sent: z.number(),
    }),
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args): Promise<{ ok: true; attempted: number; sent: number }> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const pending = await db
        .select()
        .from(schema.userEmails)
        .where(
          or(
            eq(schema.userEmails.status, "queued"),
            eq(schema.userEmails.status, "failed"),
          ),
        )
        .orderBy(schema.userEmails.id)
        .limit(50);
      let sent = 0;
      for (const row of pending) {
        if (await retryUserEmailRow(ctx, db, row)) sent++;
      }
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: "admin",
        action: "user_emails_retry",
        targetType: "user_emails",
        targetId: 0,
        targetName: "Correos a usuarios",
        detail: `Reenvío de correos a usuarios: ${sent} de ${pending.length} pendientes llegaron.`,
      });
      ctx.invalidateQueries();
      return { ok: true as const, attempted: pending.length, sent };
    },
  }),

  adminSupport: defineAction({
    description: "KYVA ADMIN: every sponsorship, collaboration and donation entry with its status, plus support totals, to supervise the program. Admin accounts only.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({
      entries: z.array(
        z.object({
          id: z.number(),
          kind: z.string(),
          name: z.string(),
          email: z.string(),
          organization: z.string(),
          tier: z.string(),
          amountMxn: z.number(),
          message: z.string(),
          donorPublic: z.boolean(),
          status: z.string(),
          reference: z.string(),
          createdAt: z.string(),
        }),
      ),
      totals: z.object({
        pending: z.number(),
        activeSponsors: z.number(),
        activeCollaborators: z.number(),
        donationsTotalMxn: z.number(),
        donationsCount: z.number(),
        sponsorshipMrrMxn: z.number(),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, args.adminId))
        .limit(1);
      if (!admin[0] || admin[0].accountType !== "admin")
        throw new Error("Acceso restringido a KYVA ADMIN.");
      const rows = await db
        .select()
        .from(schema.supportEntries)
        .orderBy(desc(schema.supportEntries.id));
      const donations = rows.filter((r) => r.kind === "donation" && r.status === "completed");
      const activeSponsors = rows.filter((r) => r.kind === "sponsorship" && r.status === "active");
      return {
        entries: rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          name: r.name,
          email: r.email,
          organization: r.organization,
          tier: r.tier,
          amountMxn: r.amountMxn,
          message: r.message,
          donorPublic: r.donorPublic,
          status: r.status,
          reference: r.reference,
          createdAt: r.createdAt.toISOString(),
        })),
        totals: {
          pending: rows.filter((r) => r.status === "pending").length,
          activeSponsors: activeSponsors.length,
          activeCollaborators: rows.filter(
            (r) => r.kind === "collaboration" && r.status === "active",
          ).length,
          donationsTotalMxn: donations.reduce((s, r) => s + r.amountMxn, 0),
          donationsCount: donations.length,
          sponsorshipMrrMxn: activeSponsors.reduce((s, r) => s + r.amountMxn, 0),
        },
      };
    },
  }),

  adminSetSupportStatus: defineAction({
    description: "KYVA ADMIN approves (activates), declines or closes a sponsorship/collaboration entry; only active sponsors appear on the public wall. Admin accounts only.",
    request: z.object({
      adminId: z.number().int().positive(),
      entryId: z.number().int().positive(),
      status: z.enum(["pending", "active", "declined", "completed"]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const admin = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, args.adminId))
        .limit(1);
      if (!admin[0] || admin[0].accountType !== "admin")
        throw new Error("Acceso restringido a KYVA ADMIN.");
      const entry = (
        await db
          .select()
          .from(schema.supportEntries)
          .where(eq(schema.supportEntries.id, args.entryId))
          .limit(1)
      )[0];
      if (!entry) throw new Error("Registro no encontrado.");
      if (entry.kind === "donation")
        throw new Error("Las donaciones ya están confirmadas y no cambian de estado.");
      await db
        .update(schema.supportEntries)
        .set({ status: args.status, updatedAt: new Date() })
        .where(eq(schema.supportEntries.id, entry.id));
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: "admin",
        action: "support_status_changed",
        targetType: "support_entry",
        targetId: entry.id,
        targetName: entry.name,
        detail: `${entry.kind}${entry.tier ? ` (${entry.tier})` : ""} · ${moneyFmt(entry.amountMxn)} → ${args.status}`,
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  // ---------- Skill tests (pruebas de habilidad) ----------

  getSkillTest: defineAction({
    description: "Returns the 5-question skill test for a marketplace category. Questions and options only — the correct answers never leave the server.",
    request: z.object({ category: z.string().trim().min(2).max(60) }),
    response: z.object({
      category: z.string(),
      questions: z.array(z.object({ q: z.string(), options: z.array(z.string()) })),
    }),
    async handler(_ctx, args) {
      const bank = SKILL_TEST_BANK[args.category];
      if (!bank) throw new Error("Todavía no hay una prueba de habilidad para esta categoría.");
      return {
        category: args.category,
        questions: bank.map((item) => ({ q: item.q, options: item.options })),
      };
    },
  }),

  submitSkillTest: defineAction({
    description: "Grades a skill-test submission server-side, stores the attempt and returns the score, whether it passed (>= 80%) and the professional's resulting triple-verification level.",
    request: z.object({
      userId: z.number().int().positive(),
      category: z.string().trim().min(2).max(60),
      answers: z.array(z.number().int().min(0).max(3)).length(5),
    }),
    response: z.object({
      score: z.number(),
      passed: z.boolean(),
      level: z.string(),
      correct: z.array(z.boolean()),
    }),
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "skill_test", 10, 1440);
      const bank = SKILL_TEST_BANK[args.category];
      if (!bank) throw new Error("Todavía no hay una prueba de habilidad para esta categoría.");
      const correctFlags = bank.map((item, i) => args.answers[i] === item.correct);
      const correct = correctFlags.reduce((a, f) => a + (f ? 1 : 0), 0);
      const score = Math.round((correct / bank.length) * 100);
      const passed = score >= SKILL_TEST_PASS_SCORE;
      await db.insert(schema.skillTests).values({ userId: args.userId, category: args.category, score, passed });
      const prof = (await db.select().from(schema.profiles).where(eq(schema.profiles.userId, args.userId)).limit(1))[0];
      let level = "";
      if (prof) {
        const { rating, reviewCount } = await ratingFor(db, args.userId);
        level = computeSkillLevel({
          credentialsReviewed: prof.credentialsReviewed,
          testPassed: passed || (await latestSkillTest(db, args.userId, prof.category))?.passed === true,
          completed: await completedContractsCount(db, args.userId),
          rating,
          reviewCount,
          isPro: prof.isPro,
        });
        await notifyUser(ctx, db, args.userId, "verification", passed
          ? `Aprobaste la prueba de habilidad de ${args.category} con ${score}/100. Tu nivel de verificación subió: ahora es “${level || "habilidad"}”.`
          : `Tu resultado en la prueba de habilidad de ${args.category} fue ${score}/100 (se aprueba con ${SKILL_TEST_PASS_SCORE}). Puedes intentarlo de nuevo cuando quieras.`, "verification", { kind: "verification", subject: "Tu verificación en KYVA", bodyText: passed
          ? `Aprobaste la prueba de habilidad de ${args.category} con ${score}/100. Tu nivel de verificación subió: ahora es “${level || "habilidad"}”.`
          : `Tu resultado en la prueba de habilidad de ${args.category} fue ${score}/100 (se aprueba con ${SKILL_TEST_PASS_SCORE}). Puedes intentarlo de nuevo cuando quieras.` });
      }
      const stUser = (await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1))[0];
      await notifyKyvaForm(ctx, db, {
        form: "skill_test",
        sourceId: 0,
        subject: `[KYVA] Prueba de habilidad (${args.category}): ${score}/100 ${passed ? "aprobada" : "no aprobada"}`,
        bodyText: [
          "Un profesional presentó la prueba de habilidad de su categoría.",
          "",
          `Usuario: ${stUser?.name ?? ""} (${stUser?.email ?? ""})`,
          `Categoría: ${args.category}`,
          `Resultado: ${score}/100 · ${passed ? "APROBADA" : "no aprobada"} (se aprueba con ${SKILL_TEST_PASS_SCORE})`,
          `Nivel de verificación resultante: ${level || "sin nivel"}`,
        ].join("\n"),
        replyTo: stUser?.email,
      });
      ctx.invalidateQueries();
      return { score, passed, level, correct: correctFlags };
    },
  }),

  mySkillTests: defineAction({
    description: "Lists the user's skill-test attempts and their current triple-verification state (cédula, test, performance, level).",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      attempts: z.array(z.object({ id: z.number(), category: z.string(), score: z.number(), passed: z.boolean(), createdAt: z.string() })),
      level: z.string(),
      hasCedula: z.boolean(),
      testPassed: z.boolean(),
      completedContracts: z.number(),
      isPro: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.skillTests)
        .where(eq(schema.skillTests.userId, args.userId))
        .orderBy(desc(schema.skillTests.id));
      const prof = (await db.select().from(schema.profiles).where(eq(schema.profiles.userId, args.userId)).limit(1))[0];
      let level = "";
      let testPassed = false;
      let completed = 0;
      if (prof) {
        const test = await latestSkillTest(db, args.userId, prof.category);
        testPassed = test?.passed ?? false;
        completed = await completedContractsCount(db, args.userId);
        const { rating, reviewCount } = await ratingFor(db, args.userId);
        level = computeSkillLevel({
          credentialsReviewed: prof.credentialsReviewed,
          testPassed,
          completed,
          rating,
          reviewCount,
          isPro: prof.isPro,
        });
      }
      return {
        attempts: rows.map((r) => ({ id: r.id, category: r.category, score: r.score, passed: r.passed, createdAt: r.createdAt.toISOString() })),
        level,
        hasCedula: prof?.credentialsReviewed ?? false,
        testPassed,
        completedContracts: completed,
        isPro: level === "pro",
      };
    },
  }),

  // ---------- Referral program ----------

  referralInfo: defineAction({
    description: "Referral program state: the user's shareable code, who they invited with each referral's status, the real wallet money earned, and whether their own first-hire discount is still pending (when they arrived invited).",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      code: z.string(),
      rewardMxn: z.number(),
      discountMxn: z.number(),
      invited: z.array(z.object({ id: z.number(), name: z.string(), status: z.string(), createdAt: z.string(), rewardedAt: z.string() })),
      totalEarned: z.number(),
      myDiscountPending: z.boolean(),
      walletBalance: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const code = await ensureReferralCode(db, args.userId);
      const rows = await db
        .select()
        .from(schema.referrals)
        .where(eq(schema.referrals.referrerId, args.userId))
        .orderBy(desc(schema.referrals.id));
      const invited = [];
      let totalEarned = 0;
      for (const r of rows) {
        const u = await db.select().from(schema.users).where(eq(schema.users.id, r.referredId)).limit(1);
        if (r.status === "rewarded") totalEarned += r.rewardMxn;
        invited.push({
          id: r.id,
          name: u[0]?.name ?? "",
          status: r.status,
          createdAt: r.createdAt.toISOString(),
          rewardedAt: r.rewardedAt ? r.rewardedAt.toISOString() : "",
        });
      }
      const mine = await db.select().from(schema.referrals).where(eq(schema.referrals.referredId, args.userId)).limit(1);
      const me = await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1);
      return {
        code,
        rewardMxn: REFERRAL_REWARD_MXN,
        discountMxn: REFERRAL_DISCOUNT_MXN,
        invited,
        totalEarned,
        myDiscountPending: !!mine[0] && !mine[0].discountUsed,
        walletBalance: me[0]?.walletBalanceMxn ?? 0,
      };
    },
  }),

  // ---------- Saved searches & alerts ----------

  saveSearch: defineAction({
    description: "Saves a search for alerts: kind=demand (a professional watching open requests of their specialty in their city) or kind=supply (a client watching new professionals). Matching events notify the owner; current matches are computed by searchAlerts.",
    request: z.object({
      userId: z.number().int().positive(),
      kind: z.enum(["demand", "supply"]),
      query: z.string().trim().max(120).default(""),
      category: z.string().trim().max(60).default(""),
      location: z.string().trim().max(120).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "save_search", 30, 60);
      // An EMPTY search is a valid saved search: it means "any new
      // professional" / "any new request". The button used to be
      // disabled with no filters and the server rejected the empty
      // save — that is exactly why "Guardar esta búsqueda" did nothing
      // on a blank Explore. Empty criteria already match everything
      // in savedSearchMatchesProfile/Request, so a broad alert simply
      // fires on every new professional (or request).
      const mine = await db.select().from(schema.savedSearches).where(eq(schema.savedSearches.userId, args.userId));
      const dup = mine.find((s) => s.kind === args.kind && s.query === args.query && s.category === args.category && s.location === args.location);
      if (dup) return { id: dup.id };
      if (mine.length >= 20) throw new Error("Ya tienes 20 búsquedas guardadas. Elimina alguna para guardar otra.");
      const [s] = await db
        .insert(schema.savedSearches)
        .values({ userId: args.userId, kind: args.kind, query: args.query, category: args.category, location: args.location })
        .returning({ id: schema.savedSearches.id });
      ctx.invalidateQueries();
      return { id: s!.id };
    },
  }),

  listSavedSearches: defineAction({
    description: "Lists the user's saved searches with their live match counts (open requests for demand, professionals for supply).",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      searches: z.array(z.object({
        id: z.number(), kind: z.string(), query: z.string(), category: z.string(), location: z.string(),
        matches: z.number(), createdAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.savedSearches)
        .where(eq(schema.savedSearches.userId, args.userId))
        .orderBy(desc(schema.savedSearches.id));
      const openReqs = await db.select().from(schema.requests).where(eq(schema.requests.status, "open"));
      const allProfiles = await db.select().from(schema.profiles);
      // Match counts follow the public marketplace: suspended accounts'
      // profiles and requests never count as matches.
      const allUsers = await db.select().from(schema.users);
      const suspendedIds = new Set(allUsers.filter((u) => u.status === "suspended").map((u) => u.id));
      return {
        searches: rows.map((s) => ({
          id: s.id, kind: s.kind, query: s.query, category: s.category, location: s.location,
          matches: s.kind === "demand"
            ? openReqs.filter((r) => r.clientId !== args.userId && !suspendedIds.has(r.clientId) && savedSearchMatchesRequest(s, r)).length
            : allProfiles.filter((p) => p.userId !== args.userId && !suspendedIds.has(p.userId) && savedSearchMatchesProfile(s, p)).length,
          createdAt: s.createdAt.toISOString(),
        })),
      };
    },
  }),

  deleteSavedSearch: defineAction({
    description: "Deletes one of the user's own saved searches.",
    request: z.object({ userId: z.number().int().positive(), searchId: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.savedSearches).where(eq(schema.savedSearches.id, args.searchId)).limit(1);
      if (!rows[0] || rows[0].userId !== args.userId) throw new Error("Búsqueda no encontrada.");
      await db.delete(schema.savedSearches).where(eq(schema.savedSearches.id, args.searchId));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  searchAlerts: defineAction({
    description: "Current real matches for the user's saved searches: open requests matching their demand searches and professionals matching their supply searches.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      requests: z.array(requestShape),
      professionals: z.array(profileShape),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const searches = await db.select().from(schema.savedSearches).where(eq(schema.savedSearches.userId, args.userId));
      const demand = searches.filter((s) => s.kind === "demand");
      const supply = searches.filter((s) => s.kind === "supply");
      // Alerts mirror the public marketplace: suspended accounts'
      // requests and profiles are never surfaced as matches.
      const allUsers = await db.select().from(schema.users);
      const suspendedIds = new Set(allUsers.filter((u) => u.status === "suspended").map((u) => u.id));
      let requests: Array<z.infer<typeof requestShape>> = [];
      let professionals: Array<z.infer<typeof profileShape>> = [];
      if (demand.length > 0) {
        const openReqs = await db
          .select()
          .from(schema.requests)
          .where(eq(schema.requests.status, "open"))
          .orderBy(desc(schema.requests.id));
        const matched = openReqs.filter((r) => r.clientId !== args.userId && !suspendedIds.has(r.clientId) && demand.some((s) => savedSearchMatchesRequest(s, r)));
        requests = await Promise.all(matched.slice(0, 12).map((r) => toRequest(db, r)));
      }
      if (supply.length > 0) {
        const allProfiles = await db.select().from(schema.profiles).orderBy(desc(schema.profiles.id));
        const matched = allProfiles.filter((p) => p.userId !== args.userId && !suspendedIds.has(p.userId) && supply.some((s) => savedSearchMatchesProfile(s, p)));
        professionals = await Promise.all(matched.slice(0, 12).map((p) => toProfile(db, p, ctx)));
      }
      return { requests, professionals };
    },
  }),

  // ---------- Presence (real, never faked) + smart recommendations + saves ----------

  heartbeat: defineAction({
    description: "Stamps the signed-in account as seen right now. The client sends it every 45 s while signed in, so KYVA CONNECT presence is real user activity: online means seen in the last 120 s, otherwise the last-seen time shows (or 'Ausente' when never seen).",
    request: z.object({ userId: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      // A heartbeat is not a privileged write: even a suspended
      // account's restricted session may stamp it (their presence is
      // never shown anywhere public while suspended anyway).
      await db.update(schema.users).set({ lastSeenAt: new Date() }).where(eq(schema.users.id, args.userId));
      return { ok: true as const };
    },
  }),

  getPresence: defineAction({
    description: "Real presence for a list of accounts: online (seen in the last 120 s) plus the last-seen time, or null when never seen.",
    request: z.object({
      // The caller (any signed-in user): the runtime's session check
      // needs a caller id in the arguments — without it this action
      // would 401 for everyone.
      userId: z.number().int().positive(),
      userIds: z.array(z.number().int().positive()).max(50),
    }),
    response: z.object({
      presence: z.array(z.object({ userId: z.number(), online: z.boolean(), lastSeenAt: z.string().nullable() })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (args.userIds.length === 0) return { presence: [] };
      const rows = await db.select().from(schema.users).where(inArray(schema.users.id, args.userIds));
      return {
        presence: rows.map((u) => {
          const p = presenceOf(u);
          return { userId: u.id, online: p.online, lastSeenAt: p.lastSeenAt };
        }),
      };
    },
  }),

  listRecommendations: defineAction({
    description: "The client's smart recommendations ('Te puede interesar'): other active professionals in the same categories as their completed contracts. Dismissable; lazily backfilled from older completed contracts so existing clients get them too.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      recommendations: z.array(
        z.object({
          id: z.number(),
          professionalId: z.number(),
          profileId: z.number(),
          name: z.string(),
          headline: z.string(),
          category: z.string(),
          avatarUrl: z.string(),
          rating: z.number().nullable(),
          reviewCount: z.number(),
          completedContracts: z.number(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await backfillRecommendations(db, args.userId);
      const rows = await db
        .select()
        .from(schema.recommendations)
        .where(and(eq(schema.recommendations.userId, args.userId), eq(schema.recommendations.status, "new")))
        .orderBy(desc(schema.recommendations.id))
        .limit(12);
      const out = [];
      for (const r of rows) {
        const prof = (await db.select().from(schema.profiles).where(eq(schema.profiles.userId, r.professionalId)).limit(1))[0];
        const owner = (await db.select().from(schema.users).where(eq(schema.users.id, r.professionalId)).limit(1))[0];
        // A recommendation whose professional was suspended (or whose
        // profile vanished) stops being shown — it comes back if the
        // account is reactivated, because the row itself is kept.
        if (!prof || !owner || owner.status !== "active") continue;
        const { rating, reviewCount } = await ratingFor(db, r.professionalId);
        out.push({
          id: r.id,
          professionalId: r.professionalId,
          profileId: prof.id,
          name: prof.businessName || owner.name,
          headline: prof.headline,
          category: r.category || prof.category,
          avatarUrl: await blobUrl(ctx, owner.avatarBlobKey),
          rating,
          reviewCount,
          completedContracts: await completedContractsCount(db, r.professionalId),
          createdAt: r.createdAt.toISOString(),
        });
      }
      return { recommendations: out };
    },
  }),

  dismissRecommendation: defineAction({
    description: "Dismisses one smart recommendation: it disappears from the client's list and is never re-created for the same contract.",
    request: z.object({ userId: z.number().int().positive(), recommendationId: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.recommendations).where(eq(schema.recommendations.id, args.recommendationId)).limit(1);
      if (!rows[0] || rows[0].userId !== args.userId) throw new Error("Recomendación no encontrada.");
      await db.update(schema.recommendations).set({ status: "dismissed" }).where(eq(schema.recommendations.id, args.recommendationId));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  listTaggableClients: defineAction({
    description: "Clients the professional may tag in a success story: the clients of their completed contracts (name + id only — the tag itself is the client's consent to appear in the case).",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({ clients: z.array(z.object({ userId: z.number(), name: z.string() })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const contracts = await db
        .select()
        .from(schema.contracts)
        .where(and(eq(schema.contracts.professionalId, args.userId), eq(schema.contracts.status, "completed")))
        .orderBy(desc(schema.contracts.id));
      const ids = [...new Set(contracts.map((c) => c.clientId))];
      if (ids.length === 0) return { clients: [] };
      const users = await db.select().from(schema.users).where(inArray(schema.users.id, ids));
      const byId = new Map(users.map((u) => [u.id, u]));
      return {
        clients: ids
          .map((id) => byId.get(id))
          .filter((u): u is typeof users[number] => !!u && u.status === "active")
          .map((u) => ({ userId: u.id, name: u.name })),
      };
    },
  }),

  toggleSaveItem: defineAction({
    description: "Saves or unsaves a success story or a service in the user's own 'Mis guardados'. Profiles use favorites instead; story likes use toggleStoryLike.",
    request: z.object({
      userId: z.number().int().positive(),
      kind: z.enum(["story", "service"]),
      targetId: z.number().int().positive(),
    }),
    response: z.object({ saved: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      if (args.kind === "story") {
        const story = (await db.select().from(schema.successStories).where(eq(schema.successStories.id, args.targetId)).limit(1))[0];
        if (!story || story.status !== "published") throw new Error("Caso no encontrado.");
        if (await isSuspended(db, story.userId)) throw new Error("El autor de este caso está suspendido: no se puede guardar su contenido mientras su cuenta siga suspendida.");
      } else {
        const svc = (await db.select().from(schema.services).where(eq(schema.services.id, args.targetId)).limit(1))[0];
        if (!svc || !svc.active) throw new Error("Servicio no encontrado.");
        const prof = (await db.select().from(schema.profiles).where(eq(schema.profiles.id, svc.profileId)).limit(1))[0];
        if (!prof || (await isSuspended(db, prof.userId))) throw new Error("Este servicio ya no está disponible.");
      }
      const mine = await db
        .select()
        .from(schema.savedItems)
        .where(and(eq(schema.savedItems.userId, args.userId), eq(schema.savedItems.kind, args.kind), eq(schema.savedItems.targetId, args.targetId)))
        .limit(1);
      let saved: boolean;
      if (mine.length > 0) {
        await db.delete(schema.savedItems).where(eq(schema.savedItems.id, mine[0]!.id));
        saved = false;
      } else {
        await db.insert(schema.savedItems).values({ userId: args.userId, kind: args.kind, targetId: args.targetId });
        saved = true;
      }
      ctx.invalidateQueries();
      return { saved };
    },
  }),

  listMyLikesAndSaves: defineAction({
    description: "Everything the user liked or saved, for their profile: liked success stories, saved stories, saved services, and favorite professionals — each with its destination, so removing one drops it from the list on the spot.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      likedStories: z.array(storyShape),
      savedStories: z.array(storyShape),
      savedServices: z.array(
        z.object({ service: serviceShape, profileId: z.number(), professionalName: z.string(), category: z.string() }),
      ),
      favoriteProfiles: z.array(profileShape),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const users = await db.select().from(schema.users);
      const suspendedIds = new Set(users.filter((u) => u.status === "suspended").map((u) => u.id));
      // Liked stories (live rows only: published, author active).
      const likeRows = await db.select().from(schema.successStoryLikes).where(eq(schema.successStoryLikes.userId, args.userId)).orderBy(desc(schema.successStoryLikes.id));
      const likedStories: Array<z.infer<typeof storyShape>> = [];
      const savedStories: Array<z.infer<typeof storyShape>> = [];
      const savedServices: Array<{ service: z.infer<typeof serviceShape>; profileId: number; professionalName: string; category: string }> = [];
      for (const l of likeRows) {
        const s = (await db.select().from(schema.successStories).where(eq(schema.successStories.id, l.storyId)).limit(1))[0];
        if (s && s.status === "published" && !suspendedIds.has(s.userId)) likedStories.push(await toStory(db, ctx, s, args.userId));
      }
      const savedRows = await db.select().from(schema.savedItems).where(eq(schema.savedItems.userId, args.userId)).orderBy(desc(schema.savedItems.id));
      for (const s of savedRows) {
        if (s.kind === "story") {
          const row = (await db.select().from(schema.successStories).where(eq(schema.successStories.id, s.targetId)).limit(1))[0];
          if (row && row.status === "published" && !suspendedIds.has(row.userId)) savedStories.push(await toStory(db, ctx, row, args.userId));
        } else {
          const svc = (await db.select().from(schema.services).where(eq(schema.services.id, s.targetId)).limit(1))[0];
          if (!svc || !svc.active) continue;
          const prof = (await db.select().from(schema.profiles).where(eq(schema.profiles.id, svc.profileId)).limit(1))[0];
          if (!prof || suspendedIds.has(prof.userId)) continue;
          const owner = (await db.select().from(schema.users).where(eq(schema.users.id, prof.userId)).limit(1))[0];
          savedServices.push({ service: toService(svc), profileId: prof.id, professionalName: prof.businessName || owner?.name || "", category: prof.category });
        }
      }
      const favs = await db.select().from(schema.favorites).where(eq(schema.favorites.userId, args.userId)).orderBy(desc(schema.favorites.id));
      const favoriteProfiles = [];
      for (const f of favs) {
        const p = (await db.select().from(schema.profiles).where(eq(schema.profiles.id, f.profileId)).limit(1))[0];
        if (p && !suspendedIds.has(p.userId)) favoriteProfiles.push(await toProfile(db, p, ctx));
      }
      return { likedStories, savedStories, savedServices, favoriteProfiles };
    },
  }),

  // ---------- Recurring plans ----------

  createRecurringPlan: defineAction({
    description: "Creates a monthly recurring plan with a professional (e.g. 4 sessions a month, monthly maintenance): the first month is charged immediately through the same KYVA PAY settlement flow as any contract (escrow double track included), and each following charge is due every 30 days until the client cancels.",
    request: z.object({
      clientId: z.number().int().positive(),
      professionalId: z.number().int().positive(),
      title: z.string().trim().min(5).max(140),
      detail: z.string().trim().max(200).default(""),
      amountMxn: z.number().int().min(50).max(1000000),
      method: z.enum(["card", "spei"]).default("card"),
      includeNda: z.boolean().default(false),
      ipTransfer: z.boolean().default(false),
    }),
    response: z.object({ planId: z.number(), contractId: z.number(), reference: z.string(), mode: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.clientId);
      await enforceRateLimit(db, `user:${args.clientId}`, "recurring_plan", 5, 60);
      // A SPEI recurring plan is a standing transfer mandate: it also
      // requires the payer's verified legal identity (antifraud rule).
      if (args.method === "spei") await requireVerifiedIdentity(db, args.clientId);
      if (args.professionalId === args.clientId) throw new Error("No puedes crear un plan recurrente contigo mismo.");
      const proUser = await db.select().from(schema.users).where(eq(schema.users.id, args.professionalId)).limit(1);
      if (!proUser[0] || proUser[0].status !== "active") throw new Error("Profesional no encontrado.");
      const now = new Date();
      const scopeParts = [args.detail];
      if (args.includeNda) scopeParts.push("Cláusula KYVA incluida sin costo: acuerdo de confidencialidad (NDA) — ambas partes se obligan a no divulgar la información compartida durante esta contratación.");
      if (args.ipTransfer) scopeParts.push("Cláusula KYVA incluida sin costo: la propiedad intelectual del trabajo entregado se cede al cliente al confirmarse el pago.");
      // Idempotency (QA E-OBS-1): the first call inserts the plan +
      // contract and THEN settles + notifies — any failure after the
      // inserts (a contended write, a failed notify) used to leave an
      // active plan behind, and the natural retry created a SECOND
      // plan and charged a second month. A retry with identical
      // parameters inside 10 minutes RESUMES the plan it already
      // created instead of charging again: a paid first month is
      // returned as-is; a still-pending first month is settled now.
      const dupPlans = await db
        .select()
        .from(schema.recurringPlans)
        .where(and(
          eq(schema.recurringPlans.clientId, args.clientId),
          eq(schema.recurringPlans.professionalId, args.professionalId),
          eq(schema.recurringPlans.title, args.title),
          eq(schema.recurringPlans.detail, args.detail),
          eq(schema.recurringPlans.amountMxn, args.amountMxn),
          eq(schema.recurringPlans.method, args.method),
          eq(schema.recurringPlans.status, "active"),
        ))
        .orderBy(desc(schema.recurringPlans.id));
      const recentPlan = dupPlans.find((p) => p.createdAt && Date.now() - p.createdAt.getTime() <= 10 * 60_000);
      let planId = recentPlan?.id;
      let contract = recentPlan
        ? (await db.select().from(schema.contracts).where(eq(schema.contracts.recurringPlanId, recentPlan.id)).orderBy(schema.contracts.id).limit(1))[0]
        : undefined;
      if (recentPlan && contract?.status === "paid") {
        // First attempt already charged: return it, charge nothing.
        const pay = (
          await db
            .select()
            .from(schema.payments)
            .where(and(eq(schema.payments.contractId, contract.id), eq(schema.payments.status, "confirmed_test")))
            .limit(1)
        )[0];
        return { planId: recentPlan.id, contractId: contract.id, reference: pay?.reference ?? "", mode: contract.paymentMode ?? "escrow" };
      }
      if (!recentPlan) {
        const [plan] = await db
          .insert(schema.recurringPlans)
          .values({
            clientId: args.clientId,
            professionalId: args.professionalId,
            title: args.title,
            detail: args.detail,
            amountMxn: args.amountMxn,
            method: args.method,
            status: "active",
            nextChargeAt: new Date(now.getTime() + 30 * 864e5),
            lastChargeAt: now,
            chargesCount: 1,
          })
          .returning({ id: schema.recurringPlans.id });
        planId = plan!.id;
      }
      if (!contract) {
        const [contractIdRow] = await db
          .insert(schema.contracts)
          .values({
            clientId: args.clientId,
            professionalId: args.professionalId,
            title: args.title,
            scope: scopeParts.filter(Boolean).join("\n"),
            amount: args.amountMxn,
            status: "pending_payment",
            includeNda: args.includeNda,
            ipTransfer: args.ipTransfer,
            // NDA con firma de ambas partes (migración 0042): todo
            // contrato nuevo lo exige, sin excepción por tipo.
            ndaRequired: true,
            recurringPlanId: planId!,
          })
          .returning({ id: schema.contracts.id });
        contract = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, contractIdRow!.id)).limit(1))[0];
      }
      if (await isSuspended(db, args.professionalId)) throw new Error(SUSPENDED_PEER_MSG);
      const settled = await settleContractPayment(db, contract!, args.clientId, args.method, ctx);
      await bestEffort("createRecurringPlan notify", () =>
        notifyUser(ctx, db, args.professionalId, "contract", `Nuevo plan recurrente: “${args.title}” por ${moneyFmt(args.amountMxn)} al mes${args.detail ? ` (${args.detail})` : ""}. El primer mes ya quedó cobrado con KYVA PAY.`, `contract:${contract!.id}`, { kind: "contract", subject: "Novedades en tu contratación de KYVA", bodyText: `Nuevo plan recurrente: “${args.title}” por ${moneyFmt(args.amountMxn)} al mes${args.detail ? ` (${args.detail})` : ""}. El primer mes ya quedó cobrado con KYVA PAY.` }));
      ctx.invalidateQueries();
      return { planId: planId!, contractId: contract!.id, reference: settled.reference, mode: settled.mode };
    },
  }),

  listRecurringPlans: defineAction({
    description: "Lists the user's recurring plans (as client or professional). Due monthly charges are processed first — each creates its own contract + payment + settlement — so an active plan really does charge automatically every 30 days; cancelled plans never charge again.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      plans: z.array(z.object({
        id: z.number(), title: z.string(), detail: z.string(), amountMxn: z.number(), method: z.string(),
        status: z.string(), role: z.string(), otherName: z.string(), chargesCount: z.number(),
        nextChargeAt: z.string(), lastChargeAt: z.string(), createdAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      // Automatic monthly charges: any active plan whose due date has
      // arrived is charged now, exactly like its first month.
      const due = await db
        .select()
        .from(schema.recurringPlans)
        .where(and(eq(schema.recurringPlans.clientId, args.userId), eq(schema.recurringPlans.status, "active")));
      const now = Date.now();
      for (const plan of due) {
        if (plan.nextChargeAt.getTime() <= now) {
          // A suspended professional is never charged: the plan is
          // left due (nextChargeAt untouched) so it charges after
          // reactivation instead of creating an orphan contract.
          if (await isSuspended(db, plan.professionalId)) continue;
          // A suspended payer never charges either: same rule, the
          // month stays due until reactivation.
          if (await isSuspended(db, plan.clientId)) continue;
          // CLAIM FIRST (audit 2026-12-08): this READ charges money,
          // and two concurrent reads both saw the same due date and
          // charged the same month twice — the client paid two months,
          // the professional was settled twice. The month is now
          // claimed with an optimistic lock on nextChargeAt: whoever
          // claims it first charges it; the other sees zero rows
          // updated and skips. A failed settlement leaves the month
          // claimed (skipped, never double-charged) instead of
          // retrying into a second charge.
          const nextChargeAt = new Date(plan.nextChargeAt.getTime() + 30 * 864e5);
          const claimed = await db
            .update(schema.recurringPlans)
            .set({ lastChargeAt: new Date(), nextChargeAt, updatedAt: new Date() })
            .where(and(eq(schema.recurringPlans.id, plan.id), eq(schema.recurringPlans.status, "active"), eq(schema.recurringPlans.nextChargeAt, plan.nextChargeAt)))
            .returning({ id: schema.recurringPlans.id });
          if (claimed.length === 0) continue;
          const monthLabel = new Date().toLocaleDateString("es-MX", { month: "long", year: "numeric" });
          const [contractIdRow] = await db
            .insert(schema.contracts)
            .values({
              clientId: plan.clientId,
              professionalId: plan.professionalId,
              title: `${plan.title} · ${monthLabel}`,
              scope: plan.detail,
              amount: plan.amountMxn,
              status: "pending_payment",
              // NDA con firma de ambas partes (migración 0042): cada
              // cobro mensual es un contrato nuevo y lo exige igual.
              ndaRequired: true,
              recurringPlanId: plan.id,
            })
            .returning({ id: schema.contracts.id });
          const contract = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, contractIdRow!.id)).limit(1))[0];
          await settleContractPayment(db, contract!, plan.clientId, plan.method, ctx);
          await db
            .update(schema.recurringPlans)
            .set({ chargesCount: plan.chargesCount + 1, updatedAt: new Date() })
            .where(eq(schema.recurringPlans.id, plan.id));
        }
      }
      const rows = await db
        .select()
        .from(schema.recurringPlans)
        .where(or(eq(schema.recurringPlans.clientId, args.userId), eq(schema.recurringPlans.professionalId, args.userId)))
        .orderBy(desc(schema.recurringPlans.id));
      const out = [];
      for (const p of rows) {
        const otherId = p.clientId === args.userId ? p.professionalId : p.clientId;
        const other = await db.select().from(schema.users).where(eq(schema.users.id, otherId)).limit(1);
        out.push({
          id: p.id, title: p.title, detail: p.detail, amountMxn: p.amountMxn, method: p.method,
          status: p.status, role: p.clientId === args.userId ? "client" : "professional",
          otherName: other[0]?.name ?? "", chargesCount: p.chargesCount,
          nextChargeAt: p.nextChargeAt.toISOString(),
          lastChargeAt: p.lastChargeAt ? p.lastChargeAt.toISOString() : "",
          createdAt: p.createdAt.toISOString(),
        });
      }
      return { plans: out };
    },
  }),

  cancelRecurringPlan: defineAction({
    description: "Cancels a recurring plan in one step: no future monthly charges are made; the already-paid current month is never clawed back.",
    request: z.object({ userId: z.number().int().positive(), planId: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      const rows = await db.select().from(schema.recurringPlans).where(eq(schema.recurringPlans.id, args.planId)).limit(1);
      const plan = rows[0];
      if (!plan || (plan.clientId !== args.userId && plan.professionalId !== args.userId)) throw new Error("Plan no encontrado.");
      if (plan.status !== "active") throw new Error("Este plan ya está cancelado.");
      await db.update(schema.recurringPlans).set({ status: "cancelled", updatedAt: new Date() }).where(eq(schema.recurringPlans.id, plan.id));
      const otherId = plan.clientId === args.userId ? plan.professionalId : plan.clientId;
      // Destination: the latest contract of this recurring plan (the
      // plan itself lives under Mis contrataciones); the contracts
      // list when there is none yet.
      const planContracts = await db.select().from(schema.contracts).where(eq(schema.contracts.recurringPlanId, plan.id)).orderBy(desc(schema.contracts.id)).limit(1);
      const planLink = planContracts[0] ? `contract:${planContracts[0].id}` : "contracts";
      await notifyUser(ctx, db, otherId, "contract", `El plan recurrente “${plan.title}” fue cancelado: no se harán más cargos mensuales. El mes ya pagado se mantiene sin cambios.`, planLink, { kind: "contract", subject: "Novedades en tu contratación de KYVA", bodyText: `El plan recurrente “${plan.title}” fue cancelado: no se harán más cargos mensuales. El mes ya pagado se mantiene sin cambios.` });
      await notifyUser(ctx, db, args.userId, "contract", `Cancelaste el plan recurrente “${plan.title}”. No se harán más cargos; el mes en curso ya pagado se mantiene.`, planLink, { kind: "contract", subject: "Novedades en tu contratación de KYVA", bodyText: `Cancelaste el plan recurrente “${plan.title}”. No se harán más cargos; el mes en curso ya pagado se mantiene.` });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  // ---------- Mi contabilidad (panel fiscal del profesional) ----------

  accounting: defineAction({
    description: "Mi contabilidad: the professional's fiscal panel computed only from real ledger rows — monthly gross income, KYVA commissions, guaranteed and held settlements, wallet deposits with their 2% fee, referral credits, and a per-entry list ready to export for their accountant.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      months: z.array(z.object({
        month: z.string(),
        grossIncome: z.number(),
        commission: z.number(),
        netIncome: z.number(),
        heldIncome: z.number(),
        depositsGross: z.number(),
        depositsFee: z.number(),
        depositsNet: z.number(),
        referralCredits: z.number(),
        subscriptionsPaid: z.number(),
      })),
      entries: z.array(z.object({
        date: z.string(), kind: z.string(), concept: z.string(),
        gross: z.number(), commission: z.number(), net: z.number(), reference: z.string(),
      })),
      totals: z.object({
        grossIncome: z.number(), commission: z.number(), netIncome: z.number(),
        heldIncome: z.number(), referralCredits: z.number(),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await processEscrowAutoReleases(db, ctx);
      const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      interface MonthAgg { grossIncome: number; commission: number; netIncome: number; heldIncome: number; depositsGross: number; depositsFee: number; depositsNet: number; referralCredits: number; subscriptionsPaid: number }
      const blank = (): MonthAgg => ({ grossIncome: 0, commission: 0, netIncome: 0, heldIncome: 0, depositsGross: 0, depositsFee: 0, depositsNet: 0, referralCredits: 0, subscriptionsPaid: 0 });
      const byMonth = new Map<string, MonthAgg>();
      const agg = (key: string): MonthAgg => {
        const m = byMonth.get(key) ?? blank();
        byMonth.set(key, m);
        return m;
      };
      const entries: Array<{ date: string; kind: string; concept: string; gross: number; commission: number; net: number; reference: string }> = [];
      // Income: confirmed service payments where the user is the pro.
      const income = await db
        .select()
        .from(schema.payments)
        .where(and(eq(schema.payments.counterpartyId, args.userId), eq(schema.payments.kind, "service"), eq(schema.payments.status, "confirmed_test")))
        .orderBy(desc(schema.payments.id));
      const payoutRows = await db.select().from(schema.payouts).where(eq(schema.payouts.professionalId, args.userId));
      const payoutByPayment = new Map(payoutRows.map((p) => [p.paymentId, p]));
      for (const p of income) {
        const eff = p.commissionMxn > 0 || p.proNetMxn > 0 ? { commission: p.commissionMxn, proNet: p.proNetMxn } : splitServicePayment(p.amount);
        const contract = p.contractId
          ? (await db.select().from(schema.contracts).where(eq(schema.contracts.id, p.contractId)).limit(1))[0]
          : undefined;
        const po = payoutByPayment.get(p.id);
        const m = agg(monthKey(p.createdAt));
        m.grossIncome += p.amount;
        m.commission += eff.commission;
        if (po?.status === "held") m.heldIncome += eff.proNet;
        else m.netIncome += eff.proNet;
        entries.push({
          date: p.createdAt.toISOString(), kind: po?.status === "held" ? "Ingreso retenido (KYVA ESCROW)" : "Ingreso por contratación",
          concept: contract?.title ?? "Contratación", gross: p.amount, commission: eff.commission, net: eff.proNet,
          reference: po?.reference ?? p.reference,
        });
      }
      // Wallet deposits (the user funding their own wallet).
      const deps = await db.select().from(schema.walletDeposits).where(eq(schema.walletDeposits.userId, args.userId)).orderBy(desc(schema.walletDeposits.id));
      for (const d of deps) {
        const m = agg(monthKey(d.createdAt));
        m.depositsGross += d.grossMxn;
        m.depositsFee += d.feeMxn;
        m.depositsNet += d.netMxn;
        entries.push({ date: d.createdAt.toISOString(), kind: "Depósito a KYVA WALLET", concept: "Fondeo de wallet (cargo por depósito 2%)", gross: d.grossMxn, commission: d.feeMxn, net: d.netMxn, reference: d.reference });
      }
      // Subscriptions the user paid (100% to KYVA).
      const subs = await db
        .select()
        .from(schema.payments)
        .where(and(eq(schema.payments.userId, args.userId), eq(schema.payments.kind, "subscription"), eq(schema.payments.status, "confirmed_test")));
      for (const p of subs) {
        agg(monthKey(p.createdAt)).subscriptionsPaid += p.amount;
        entries.push({ date: p.createdAt.toISOString(), kind: "Membresía KYVA", concept: planDisplayName(p.plan as PlanKey), gross: p.amount, commission: 0, net: -p.amount, reference: p.reference });
      }
      // Referral credits (real wallet money, both directions of the row).
      const refs = await db
        .select()
        .from(schema.referrals)
        .where(or(eq(schema.referrals.referrerId, args.userId), eq(schema.referrals.referredId, args.userId)));
      for (const r of refs) {
        if (r.status !== "rewarded" || !r.rewardedAt) continue;
        agg(monthKey(r.rewardedAt)).referralCredits += r.rewardMxn;
        entries.push({
          date: r.rewardedAt.toISOString(), kind: "Crédito por referido",
          concept: r.referrerId === args.userId ? "Recompensa por invitar (primera contratación del invitado)" : "Recompensa de bienvenida por invitación",
          gross: r.rewardMxn, commission: 0, net: r.rewardMxn, reference: `KYVA-REF-${r.id}`,
        });
      }
      entries.sort((a, b) => b.date.localeCompare(a.date));
      // Last 12 calendar months, newest first.
      const months = [];
      const now = new Date();
      for (let i = 0; i < 12; i++) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const key = monthKey(d);
        months.push({ month: key, ...(byMonth.get(key) ?? blank()) });
      }
      const totals = months.reduce(
        (a, m) => ({
          grossIncome: a.grossIncome + m.grossIncome,
          commission: a.commission + m.commission,
          netIncome: a.netIncome + m.netIncome,
          heldIncome: a.heldIncome + m.heldIncome,
          referralCredits: a.referralCredits + m.referralCredits,
        }),
        { grossIncome: 0, commission: 0, netIncome: 0, heldIncome: 0, referralCredits: 0 },
      );
      return { months, entries: entries.slice(0, 300), totals };
    },
  }),

  // ---------- KYVA PRO curation (KYVA ADMIN) ----------

  adminProCuration: defineAction({
    description: "KYVA ADMIN: every professional profile with its computed triple-verification level, performance counters and PRO curation flag, for the KYVA PRO curation panel.",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({
      profiles: z.array(z.object({
        profileId: z.number(), userId: z.number(), name: z.string(), category: z.string(),
        level: z.string(), hasCedula: z.boolean(), testPassed: z.boolean(),
        completedContracts: z.number(), rating: z.number().nullable(), reviewCount: z.number(), isPro: z.boolean(),
        // Duplicate guard visibility: true when ANOTHER account owns
        // an exactly-equal profile (same normalized owner/business
        // name, same category) — the pairs KYVA ADMIN may need to
        // review (e.g. a seeded example next to a real self-signup).
        possibleDuplicate: z.boolean(), duplicateNote: z.string(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const rows = await db.select().from(schema.profiles).orderBy(desc(schema.profiles.id));
      const out = [];
      for (const p of rows) {
        const owner = await db.select().from(schema.users).where(eq(schema.users.id, p.userId)).limit(1);
        const test = await latestSkillTest(db, p.userId, p.category);
        const completed = await completedContractsCount(db, p.userId);
        const { rating, reviewCount } = await ratingFor(db, p.userId);
        const level = computeSkillLevel({
          credentialsReviewed: p.credentialsReviewed,
          testPassed: test?.passed ?? false,
          completed,
          rating,
          reviewCount,
          isPro: p.isPro,
        });
        const dup = await findDuplicateProfile(db, {
          userId: p.userId,
          ownerName: owner[0]?.name ?? "",
          businessName: p.businessName,
          category: p.category,
        });
        out.push({
          profileId: p.id, userId: p.userId, name: p.businessName || owner[0]?.name || "", category: p.category,
          level, hasCedula: p.credentialsReviewed, testPassed: test?.passed ?? false,
          completedContracts: completed, rating, reviewCount, isPro: level === "pro",
          possibleDuplicate: dup !== null,
          duplicateNote: dup ? `Posible duplicado del perfil #${dup.profile.id} (${dup.profile.businessName || dup.ownerName}) en la misma categoría.` : "",
        });
      }
      return { profiles: out };
    },
  }),

  adminSetPro: defineAction({
    description: "KYVA ADMIN curates KYVA PRO: grants or revokes the PRO curation flag on a professional profile. The flag only takes visible effect when the profile also holds the cédula and a passed skill test (the level computation enforces it).",
    request: z.object({
      adminId: z.number().int().positive(),
      profileId: z.number().int().positive(),
      isPro: z.boolean(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const prof = (await db.select().from(schema.profiles).where(eq(schema.profiles.id, args.profileId)).limit(1))[0];
      if (!prof) throw new Error("Perfil no encontrado.");
      await db.update(schema.profiles).set({ isPro: args.isPro }).where(eq(schema.profiles.id, prof.id));
      await notifyUser(ctx, db, prof.userId, "verification", args.isPro
        ? "KYVA ADMIN te incluyó en la curaduría KYVA PRO. Tu insignia PRO se muestra mientras mantengas tu cédula comprobada y tu prueba de habilidad aprobada."
        : "KYVA ADMIN retiró tu curaduría KYVA PRO. Tu nivel de verificación sigue siendo el que marcan tu cédula, tu prueba de habilidad y tu desempeño.", "verification", { kind: "verification", subject: "Tu verificación en KYVA", bodyText: args.isPro
        ? "KYVA ADMIN te incluyó en la curaduría KYVA PRO. Tu insignia PRO se muestra mientras mantengas tu cédula comprobada y tu prueba de habilidad aprobada."
        : "KYVA ADMIN retiró tu curaduría KYVA PRO. Tu nivel de verificación sigue siendo el que marcan tu cédula, tu prueba de habilidad y tu desempeño." });
      const proOwner = (await db.select().from(schema.users).where(eq(schema.users.id, prof.userId)).limit(1))[0];
      await logAdminAction(db, {
        actorId: admin[0].id,
        actorName: admin[0].name,
        actorRole: "admin",
        action: args.isPro ? "pro_granted" : "pro_revoked",
        targetType: "profile",
        targetId: prof.id,
        targetName: proOwner?.name ?? `perfil #${prof.id}`,
        detail: args.isPro ? "Curaduría KYVA PRO otorgada." : "Curaduría KYVA PRO retirada.",
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),
  // ---------- SÚPER ADMIN (/ddadmin) — el CEO ----------
  // The super admin IS an admin (account_type "admin" + is_super_admin)
  // with elevated powers: it uses /admin exactly like any admin, and
  // ONLY it can activate, deactivate or delete ADMIN accounts, from
  // its own door (/ddadmin) with its own username, activation code
  // and password. Admin accounts can never enter /ddadmin (their
  // sign-in is refused here), and the super admin itself can never be
  // suspended or deleted — the actions below refuse any target that
  // is a super admin, including the caller.

  superAdminAuthStatus: defineAction({
    description: "Reports the super admin door state for the /ddadmin route: the username of the super admin account that still awaits its one-time activation (the CEO's first, then the assistant's), and whether any super admin account still awaits activation.",
    request: z.object({}),
    response: z.object({ username: z.string(), activationRequired: z.boolean() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      // Two super admin accounts share this door (CEO + assistant DÍA);
      // the activation form shows while EITHER still awaits activation.
      const rows = await db
        .select()
        .from(schema.users)
        .where(inArray(schema.users.username, [SUPER_ADMIN_USERNAME, DIA_ADMIN_USERNAME]));
      const pending = rows.find((r) => r.username === SUPER_ADMIN_USERNAME && r.mustChangePassword)
        ?? rows.find((r) => r.username === DIA_ADMIN_USERNAME && r.mustChangePassword);
      return { username: pending?.username ?? SUPER_ADMIN_USERNAME, activationRequired: !!pending };
    },
  }),

  superAdminActivate: defineAction({
    description: "One-time activation of a super admin account from the /ddadmin route: the CEO's account or the assistant DÍA's account. The presented code selects the account (each has its own code-hash setting; only the SHA-256 hash is stored and the code is consumed on use) and the account sets its own strong password. Works only while the account has no password yet.",
    request: z.object({
      code: z.string().trim().min(8).max(80),
      newPassword: z.string().min(12).max(72),
    }),
    response: z.object({ user: userShape, sessionToken: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      await enforceRateLimit(db, "platform:superadmin_activation", "superadmin_activation", 5, 60);
      const presented = await sha256Hex(args.code.replace(/\s+/g, "").toUpperCase());
      // The code itself selects the account: each super admin account
      // has its own one-time code hash (CEO: superadmin_activation_
      // code_hash; assistant DÍA: dia_admin_activation_code_hash).
      // Errors stay generic — they never reveal which account a code
      // belongs to, or whether an account exists.
      const candidates: { username: string; codeSetting: string }[] = [
        { username: SUPER_ADMIN_USERNAME, codeSetting: "superadmin_activation_code_hash" },
        { username: DIA_ADMIN_USERNAME, codeSetting: "dia_admin_activation_code_hash" },
      ];
      let u: (typeof schema.users.$inferSelect) | undefined;
      let codeSetting = "";
      for (const c of candidates) {
        const rows = await db.select().from(schema.users).where(eq(schema.users.username, c.username)).limit(1);
        const row = rows[0];
        if (!row || !row.isSuperAdmin || !row.mustChangePassword) continue;
        const storedHash = await getSetting(db, c.codeSetting);
        if (storedHash && presented === storedHash) {
          u = row;
          codeSetting = c.codeSetting;
          break;
        }
      }
      if (!u) {
        await logSecurityEvent(db, "superadmin", "login_fail");
        throw new Error("Código de activación incorrecto. Revisa el código que se te entregó en privado.");
      }
      assertPasswordStrength(args.newPassword, u.email);
      const [updated] = await db
        .update(schema.users)
        .set({ passwordHash: await hashPassword(args.newPassword), mustChangePassword: false })
        .where(eq(schema.users.id, u.id))
        .returning();
      // One-time means one time: that account's code hash is wiped on
      // use, so the code can never activate (or re-activate) anything
      // again. The other account's code is untouched.
      await setSetting(db, codeSetting, "");
      await logSecurityEvent(db, u.email, "login_ok");
      ctx.invalidateQueries();
      return { user: toUser(updated!), sessionToken: await issueSession(db, updated!.id) };
    },
  }),

  superAdminLogin: defineAction({
    description: "Super admin sign-in for the /ddadmin route: only the CEO's account (username dilan.ceo, or its email) and the assistant's (dia.admin, or its email), with the same brute-force lockout as the admin login. Normal admin accounts are refused here — /ddadmin is the CEO's door only.",
    request: z.object({
      username: z.string().trim().max(60),
      password: z.string().min(1).max(72),
    }),
    response: z.object({ user: userShape, sessionToken: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      const username = args.username.toLowerCase();
      // Resolve the identifier: FIRST by username, THEN by email —
      // both lowercased. The authorization check below uses the
      // RESOLVED account's username, never the raw input.
      const rows = await db.select().from(schema.users).where(eq(schema.users.username, username)).limit(1);
      let u = rows[0];
      if (!u) {
        const byEmail = await db.select().from(schema.users).where(eq(schema.users.email, username)).limit(1);
        u = byEmail[0];
      }
      // Both super admin accounts share this door: the CEO's
      // (dilan.ceo) and the assistant's (dia.admin). A normal admin
      // account is still refused here.
      if (!u || u.accountType !== "admin" || !u.isSuperAdmin || (u.username !== SUPER_ADMIN_USERNAME && u.username !== DIA_ADMIN_USERNAME)) {
        await burnPasswordCycle(args.password);
        throw new Error("Usuario o contraseña incorrectos.");
      }
      const fails = await recentSecurityEvents(db, u.email, "login_fail", 15);
      if (fails >= 5) {
        throw new Error("Demasiados intentos fallidos. Por seguridad, espera 15 minutos antes de intentarlo de nuevo.");
      }
      if (u.mustChangePassword) {
        await burnPasswordCycle(args.password);
        await logSecurityEvent(db, u.email, "login_fail");
        throw new Error(SUPER_ADMIN_SETUP_MSG);
      }
      if (u.status === "suspended") throw new Error("Esta cuenta está suspendida. Contacta a soporte KYVA.");
      const matched = await verifyPassword(args.password, u.passwordHash);
      if (!matched) {
        await logSecurityEvent(db, u.email, "login_fail");
        throw new Error("Usuario o contraseña incorrectos.");
      }
      await logSecurityEvent(db, u.email, "login_ok");
      if (matched === "legacy" || matched === "v2") {
        await db.update(schema.users).set({ passwordHash: await hashPassword(args.password) }).where(eq(schema.users.id, u.id));
      }
      return { user: toUser(u), sessionToken: await issueSession(db, u.id) };
    },
  }),

  superAdminAccounts: defineAction({
    description: "Súper admin (/ddadmin): every admin account (with its activation and status state) plus the full history of admin-account activations, deactivations and deletions. Super admin only.",
    request: z.object({ superAdminId: z.number().int().positive() }),
    response: z.object({
      accounts: z.array(z.object({
        id: z.number(), name: z.string(), email: z.string(), username: z.string(),
        status: z.string(), activationPending: z.boolean(), isSuperAdmin: z.boolean(),
        createdAt: z.string(),
      })),
      events: z.array(z.object({
        id: z.number(), actorName: z.string(), targetName: z.string(), targetEmail: z.string(),
        targetUsername: z.string(), action: z.string(), createdAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const me = (await db.select().from(schema.users).where(eq(schema.users.id, args.superAdminId)).limit(1))[0];
      if (!me || me.accountType !== "admin" || !me.isSuperAdmin) {
        throw new Error("Acceso restringido al súper admin (CEO) de KYVA.");
      }
      const rows = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin")).orderBy(desc(schema.users.id));
      const evs = await db.select().from(schema.adminAccountEvents).orderBy(desc(schema.adminAccountEvents.id)).limit(100);
      return {
        accounts: rows.map((u) => ({
          id: u.id, name: u.name, email: u.email, username: u.username,
          status: u.status, activationPending: u.mustChangePassword, isSuperAdmin: u.isSuperAdmin,
          createdAt: u.createdAt.toISOString(),
        })),
        events: evs.map((e) => ({
          id: e.id, actorName: e.actorName, targetName: e.targetName, targetEmail: e.targetEmail,
          targetUsername: e.targetUsername, action: e.action, createdAt: e.createdAt.toISOString(),
        })),
      };
    },
  }),

  superAdminStats: defineAction({
    description: "Súper admin (/ddadmin): the platform's real numbers, computed only from database aggregates — active users, completed and approved contracts, and the money collected for KYVA with its breakdown per source (service commissions, subscriptions, wallet deposit fees, active sponsorships, donations). Zero shows as zero; nothing is seeded or invented. Super admin only.",
    request: z.object({ superAdminId: z.number().int().positive() }),
    response: z.object({
      activeUsers: z.object({
        total: z.number(),
        clients: z.number(),
        professionals: z.number(),
        companies: z.number(),
        admins: z.number(),
      }),
      contracts: z.object({
        total: z.number(),
        completed: z.number(),
        approved: z.number(),
        paid: z.number(),
        inProgress: z.number(),
        delivered: z.number(),
        refunded: z.number(),
        cancelled: z.number(),
      }),
      money: z.object({
        serviceCommissionMxn: z.number(),
        subscriptionRevenueMxn: z.number(),
        walletFeeMxn: z.number(),
        sponsorshipMrrMxn: z.number(),
        activeSponsorships: z.number(),
        donationsTotalMxn: z.number(),
        donationsCount: z.number(),
        totalMxn: z.number(),
      }),
      generatedAt: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const me = (await db.select().from(schema.users).where(eq(schema.users.id, args.superAdminId)).limit(1))[0];
      if (!me || me.accountType !== "admin" || !me.isSuperAdmin) {
        throw new Error("Acceso restringido al súper admin (CEO) de KYVA.");
      }
      const allUsers = await db.select().from(schema.users);
      const active = allUsers.filter((u) => u.status === "active");
      const contracts = await db.select().from(schema.contracts);
      const byStatus = (s: string) => contracts.filter((c) => c.status === s).length;
      // KYVA's money, from real ledger rows only. Confirmed test
      // payments only; a refunded payment flips to refunded_test and
      // drops out of every total at once. Service commission is the
      // recorded 5% (derived from the amount when an old row has none);
      // subscriptions pay 100% to KYVA, so their whole amount counts.
      const pays = await db
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.status, "confirmed_test"));
      const serviceCommission = pays
        .filter((p) => p.kind === "service")
        .reduce((a, p) => a + (p.commissionMxn > 0 ? p.commissionMxn : Math.round(p.amount * PAYMENT_PROVIDER.commissionRate)), 0);
      const subscriptionRevenue = pays
        .filter((p) => p.kind === "subscription")
        .reduce((a, p) => a + p.amount, 0);
      const deposits = await db
        .select()
        .from(schema.walletDeposits)
        .where(eq(schema.walletDeposits.status, "confirmed_test"));
      const walletFees = deposits.reduce((a, d) => a + d.feeMxn, 0);
      const support = await db.select().from(schema.supportEntries);
      const activeSponsors = support.filter((s) => s.kind === "sponsorship" && s.status === "active");
      const sponsorshipMrr = activeSponsors.reduce((a, s) => a + s.amountMxn, 0);
      const donations = support.filter((s) => s.kind === "donation" && s.status === "completed");
      const donationsTotal = donations.reduce((a, s) => a + s.amountMxn, 0);
      return {
        activeUsers: {
          total: active.length,
          clients: active.filter((u) => u.accountType === "client").length,
          professionals: active.filter((u) => u.accountType === "professional").length,
          companies: active.filter((u) => u.accountType === "company").length,
          admins: active.filter((u) => u.accountType === "admin").length,
        },
        contracts: {
          total: contracts.length,
          completed: byStatus("completed"),
          // Approved = accepted and paid: the proposal was accepted and
          // the client paid, so the contract is being (or was) worked.
          approved: contracts.filter((c) => ["paid", "in_progress", "delivered", "completed"].includes(c.status)).length,
          paid: byStatus("paid"),
          inProgress: byStatus("in_progress"),
          delivered: byStatus("delivered"),
          refunded: byStatus("refunded"),
          cancelled: byStatus("cancelled"),
        },
        money: {
          serviceCommissionMxn: serviceCommission,
          subscriptionRevenueMxn: subscriptionRevenue,
          walletFeeMxn: walletFees,
          sponsorshipMrrMxn: sponsorshipMrr,
          activeSponsorships: activeSponsors.length,
          donationsTotalMxn: donationsTotal,
          donationsCount: donations.length,
          // Sponsorships enter as one monthly fee per active sponsor
          // (their MRR); the label next to the number says so.
          totalMxn: serviceCommission + subscriptionRevenue + walletFees + sponsorshipMrr + donationsTotal,
        },
        generatedAt: new Date().toISOString(),
      };
    },
  }),

  superAdminAuditLog: defineAction({
    description: "Súper admin (/ddadmin): the complete audit timeline of everything administrators did — this table's own entries (account suspensions/reactivations, verification decisions, VIP/PRO grants, payment-verification reviews, report/dispute/refund resolutions, sponsorship decisions, contact handling, settings changes) PLUS the pre-existing admin-account change history and site-editor history, unified and newest first. Super admin only.",
    request: z.object({ superAdminId: z.number().int().positive() }),
    response: z.object({
      entries: z.array(
        z.object({
          id: z.string(),
          actorName: z.string(),
          actionKey: z.string(),
          actionLabel: z.string(),
          targetType: z.string(),
          targetName: z.string(),
          detail: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const me = (await db.select().from(schema.users).where(eq(schema.users.id, args.superAdminId)).limit(1))[0];
      if (!me || me.accountType !== "admin" || !me.isSuperAdmin) {
        throw new Error("Acceso restringido al súper admin (CEO) de KYVA.");
      }
      const labels: Record<string, string> = {
        user_suspended: "Cuenta suspendida",
        user_reactivated: "Cuenta reactivada",
        verification_approved: "Verificación aprobada",
        verification_rejected: "Verificación rechazada",
        identity_verified: "Identidad verificada (antifraude)",
        identity_rejected: "Identidad rechazada (antifraude)",
        payment_verified: "Pago manual verificado",
        payment_rejected: "Pago manual rechazado",
        vip_granted: "VIP otorgado",
        vip_revoked: "VIP retirado",
        pro_granted: "KYVA PRO otorgado",
        pro_revoked: "KYVA PRO retirado",
        report_resolved: "Reporte resuelto",
        report_dismissed: "Reporte descartado",
        dispute_resolved: "Disputa resuelta (RESOLVE)",
        refund_approved: "Reembolso aprobado",
        refund_rejected: "Reembolso rechazado",
        support_status_changed: "Patrocinio/colaboración actualizado",
        story_approved: "Caso de éxito aprobado",
        story_rejected: "Caso de éxito rechazado",
        reset_code_issued: "Código de recuperación emitido (manual)",
        contact_email_changed: "Buzón de contacto cambiado",
        contact_retry: "Reenvío de mensajes de contacto",
        form_emails_retry: "Reenvío de avisos por correo",
        settings_changed: "Configuración cambiada",
        admin_activated: "Cuenta admin activada",
        admin_deactivated: "Cuenta admin desactivada",
        admin_deleted: "Cuenta admin eliminada",
        admin_password_reset: "Contraseña de admin restablecida",
        site_text: "Texto del sitio cambiado",
        site_image: "Imagen del sitio reemplazada",
        site_hidden: "Sección oculta",
        site_shown: "Sección visible de nuevo",
        site_restored: "Contenido restaurado a original",
      };
      const labelFor = (key: string) => labels[key] ?? key;
      const entries: Array<{
        id: string; actorName: string; actionKey: string; actionLabel: string;
        targetType: string; targetName: string; detail: string; createdAt: string;
      }> = [];
      const auditRows = await db.select().from(schema.adminAuditLog).orderBy(desc(schema.adminAuditLog.id)).limit(200);
      for (const r of auditRows) {
        entries.push({
          id: `audit-${r.id}`,
          actorName: r.actorName,
          actionKey: r.action,
          actionLabel: labelFor(r.action),
          targetType: r.targetType,
          targetName: r.targetName,
          detail: r.detail,
          createdAt: r.createdAt.toISOString(),
        });
      }
      // Legacy history 1: admin-account activations/deactivations/deletions.
      const accountEvents = await db.select().from(schema.adminAccountEvents).orderBy(desc(schema.adminAccountEvents.id)).limit(100);
      for (const e of accountEvents) {
        const key = e.action === "activated" ? "admin_activated" : e.action === "deactivated" ? "admin_deactivated" : e.action === "password_reset" ? "admin_password_reset" : "admin_deleted";
        entries.push({
          id: `account-${e.id}`,
          actorName: e.actorName,
          actionKey: key,
          actionLabel: labelFor(key),
          targetType: "admin_account",
          targetName: `${e.targetName}${e.targetUsername ? ` (${e.targetUsername})` : ""} · ${e.targetEmail}`,
          detail: "",
          createdAt: e.createdAt.toISOString(),
        });
      }
      // Legacy history 2: live site-editor changes (text, image, hide/show, restore).
      const siteEvents = await db.select().from(schema.siteContentEvents).orderBy(desc(schema.siteContentEvents.id)).limit(100);
      for (const e of siteEvents) {
        const key = e.action === "text" ? "site_text" : e.action === "image" ? "site_image" : e.action === "hidden" ? "site_hidden" : e.action === "shown" ? "site_shown" : "site_restored";
        entries.push({
          id: `site-${e.id}`,
          actorName: e.actorName,
          actionKey: key,
          actionLabel: labelFor(key),
          targetType: "site_content",
          targetName: e.slotLabel || e.slotKey,
          detail: e.detail,
          createdAt: e.createdAt.toISOString(),
        });
      }
      entries.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
      return { entries: entries.slice(0, 200) };
    },
  }),

  superAdminSetAdminStatus: defineAction({
    description: "Súper admin only: activates or deactivates (suspends) an ADMIN account and records the change in the /ddadmin history. Refuses super admin targets — the CEO's account can never be suspended.",
    request: z.object({
      superAdminId: z.number().int().positive(),
      targetUserId: z.number().int().positive(),
      status: z.enum(["active", "suspended"]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const me = (await db.select().from(schema.users).where(eq(schema.users.id, args.superAdminId)).limit(1))[0];
      if (!me || me.accountType !== "admin" || !me.isSuperAdmin) {
        throw new Error("Acceso restringido al súper admin (CEO) de KYVA.");
      }
      const target = (await db.select().from(schema.users).where(eq(schema.users.id, args.targetUserId)).limit(1))[0];
      if (!target || target.accountType !== "admin") throw new Error("Cuenta de administración no encontrada.");
      if (target.isSuperAdmin || target.id === me.id) {
        throw new Error("La cuenta del súper admin no se puede desactivar ni suspender.");
      }
      await db.update(schema.users).set({ status: args.status }).where(eq(schema.users.id, target.id));
      await db.insert(schema.adminAccountEvents).values({
        actorId: me.id, actorName: me.name,
        targetId: target.id, targetName: target.name, targetEmail: target.email, targetUsername: target.username,
        action: args.status === "active" ? "activated" : "deactivated",
      });
      await logAdminAction(db, {
        actorId: me.id,
        actorName: me.name,
        actorRole: "super_admin",
        action: args.status === "active" ? "admin_activated" : "admin_deactivated",
        targetType: "admin_account",
        targetId: target.id,
        targetName: `${target.name} (${target.username}) · ${target.email}`,
        detail: args.status === "active" ? "Cuenta de administración activada por el CEO." : "Cuenta de administración desactivada por el CEO.",
      });
      await notifyUser(ctx, db, target.id, "account", args.status === "active"
        ? "El súper admin (CEO) reactivó tu cuenta de administración: ya puedes entrar a KYVA ADMIN de nuevo."
        : "El súper admin (CEO) desactivó tu cuenta de administración: ya no puedes entrar a KYVA ADMIN. Si crees que es un error, contacta al CEO.", "admin", { kind: "account", subject: "Tu cuenta KYVA", bodyText: args.status === "active"
        ? "El súper admin (CEO) reactivó tu cuenta de administración: ya puedes entrar a KYVA ADMIN de nuevo."
        : "El súper admin (CEO) desactivó tu cuenta de administración: ya no puedes entrar a KYVA ADMIN. Si crees que es un error, contacta al CEO." });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  superAdminDeleteAdmin: defineAction({
    description: "Súper admin only: permanently deletes an ADMIN account and records the deletion in the /ddadmin history (the history row keeps the account's name, email and username after the account is gone). Refuses super admin targets.",
    request: z.object({
      superAdminId: z.number().int().positive(),
      targetUserId: z.number().int().positive(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const me = (await db.select().from(schema.users).where(eq(schema.users.id, args.superAdminId)).limit(1))[0];
      if (!me || me.accountType !== "admin" || !me.isSuperAdmin) {
        throw new Error("Acceso restringido al súper admin (CEO) de KYVA.");
      }
      const target = (await db.select().from(schema.users).where(eq(schema.users.id, args.targetUserId)).limit(1))[0];
      if (!target || target.accountType !== "admin") throw new Error("Cuenta de administración no encontrada.");
      if (target.isSuperAdmin || target.id === me.id) {
        throw new Error("La cuenta del súper admin no se puede eliminar.");
      }
      // Clear the rows that reference the account so the delete is
      // clean. Admin accounts own no marketplace content by design,
      // but the cleanup covers every personal table anyway (messages,
      // conversations, proposals, requests, bookings, disputes,
      // reports, verifications, wallet, reviews, workspace, stories,
      // referrals and the profile with its services). Shared FINANCIAL
      // records (contracts, payments, settlements) are never deleted:
      // if one of those still references the account, the delete is
      // refused with a clear message and deactivation is the path.
      const tid = target.id;
      const myConvs = await db.select({ id: schema.conversations.id }).from(schema.conversations)
        .where(or(eq(schema.conversations.clientId, tid), eq(schema.conversations.professionalId, tid)));
      if (myConvs.length > 0) {
        await db.delete(schema.messages).where(inArray(schema.messages.conversationId, myConvs.map((c) => c.id)));
        await db.delete(schema.conversations).where(inArray(schema.conversations.id, myConvs.map((c) => c.id)));
      }
      await db.delete(schema.messages).where(eq(schema.messages.senderId, tid));
      const myStories = await db.select({ id: schema.successStories.id }).from(schema.successStories).where(eq(schema.successStories.userId, tid));
      if (myStories.length > 0) {
        await db.delete(schema.successStoryLikes).where(inArray(schema.successStoryLikes.storyId, myStories.map((s) => s.id)));
        await db.delete(schema.successStories).where(eq(schema.successStories.userId, tid));
      }
      await db.delete(schema.successStoryLikes).where(eq(schema.successStoryLikes.userId, tid));
      const myProfiles = await db.select({ id: schema.profiles.id }).from(schema.profiles).where(eq(schema.profiles.userId, tid));
      if (myProfiles.length > 0) {
        await db.delete(schema.services).where(inArray(schema.services.profileId, myProfiles.map((p) => p.id)));
        await db.delete(schema.profileViews).where(inArray(schema.profileViews.profileId, myProfiles.map((p) => p.id)));
        await db.delete(schema.favorites).where(inArray(schema.favorites.profileId, myProfiles.map((p) => p.id)));
        await db.delete(schema.bookings).where(inArray(schema.bookings.profileId, myProfiles.map((p) => p.id)));
        await db.delete(schema.profiles).where(eq(schema.profiles.userId, tid));
      }
      await db.delete(schema.notifications).where(eq(schema.notifications.userId, tid));
      await db.delete(schema.subscriptions).where(eq(schema.subscriptions.userId, tid));
      await db.delete(schema.passwordResets).where(eq(schema.passwordResets.userId, tid));
      await db.delete(schema.favorites).where(eq(schema.favorites.userId, tid));
      await db.delete(schema.savedSearches).where(eq(schema.savedSearches.userId, tid));
      await db.delete(schema.verifications).where(eq(schema.verifications.userId, tid));
      await db.delete(schema.walletDeposits).where(eq(schema.walletDeposits.userId, tid));
      await db.delete(schema.bookings).where(or(eq(schema.bookings.clientId, tid), eq(schema.bookings.professionalId, tid)));
      await db.delete(schema.disputes).where(eq(schema.disputes.reporterId, tid));
      await db.delete(schema.reports).where(eq(schema.reports.reporterId, tid));
      await db.delete(schema.reviews).where(or(eq(schema.reviews.clientId, tid), eq(schema.reviews.professionalId, tid)));
      await db.delete(schema.projectTasks).where(eq(schema.projectTasks.authorId, tid));
      await db.delete(schema.projectDeliverables).where(eq(schema.projectDeliverables.authorId, tid));
      await db.delete(schema.proposals).where(eq(schema.proposals.professionalId, tid));
      await db.delete(schema.requests).where(eq(schema.requests.clientId, tid));
      await db.delete(schema.referrals).where(or(eq(schema.referrals.referrerId, tid), eq(schema.referrals.referredId, tid)));
      try {
        await db.delete(schema.users).where(eq(schema.users.id, tid));
      } catch {
        throw new Error("Esta cuenta de administración tiene registros financieros compartidos (contratos o pagos) que no se pueden borrar sin dañar el historial de otras personas. Desactívala en su lugar: pierde el acceso al instante y el historial queda intacto.");
      }
      // History last, only once the account is really gone — with
      // snapshots, because after the delete this row is the only
      // record that the admin account ever existed.
      await db.insert(schema.adminAccountEvents).values({
        actorId: me.id, actorName: me.name,
        targetId: target.id, targetName: target.name, targetEmail: target.email, targetUsername: target.username,
        action: "deleted",
      });
      await logAdminAction(db, {
        actorId: me.id,
        actorName: me.name,
        actorRole: "super_admin",
        action: "admin_deleted",
        targetType: "admin_account",
        targetId: target.id,
        targetName: `${target.name} (${target.username}) · ${target.email}`,
        detail: "Cuenta de administración eliminada de forma permanente por el CEO.",
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  // CEO-only password reset for ADMIN accounts (no migration: the
  // password hash column already exists). Motivated by the assistant
  // DÍA's account (dia.admin) whose password was forgotten: there was
  // no way to recover an admin password — changePassword needs the
  // current password, resetPassword is email-only for non-admin
  // accounts, and superAdminActivate only works while
  // mustChangePassword=true (the one-time code is already consumed).
  // ONLY the CEO account (dilan.ceo) may call this: dia.admin cannot
  // reset anyone's password, and the CEO cannot reset his own here
  // (changePassword is the path for that). The target keeps its status
  // and roles; only the password hash changes and mustChangePassword
  // is cleared, so the account signs in with the new password at once.
  // The new password is never returned in the response.
  superAdminResetAdminPassword: defineAction({
    description: "CEO only: resets the password of another ADMIN account (the assistant dia.admin's forgotten password is the case that motivated this) and records the reset in the /ddadmin history. Only the CEO account (dilan.ceo) may call it — dia.admin cannot reset anyone's password, and the CEO cannot reset his own here (changePassword is the path for that). The target keeps its status and roles; only the password hash changes and mustChangePassword is cleared.",
    request: z.object({
      superAdminId: z.number().int().positive(),
      targetUserId: z.number().int().positive(),
      newPassword: z.string().min(12).max(72),
    }),
    response: z.object({ user: userShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      const me = (await db.select().from(schema.users).where(eq(schema.users.id, args.superAdminId)).limit(1))[0];
      // Strict authorization: the caller must be the CEO account
      // itself — admin + super admin + username exactly dilan.ceo.
      // Any other caller (including dia.admin) gets the same generic
      // restricted-access error.
      if (!me || me.accountType !== "admin" || !me.isSuperAdmin || me.username !== SUPER_ADMIN_USERNAME) {
        throw new Error("Acceso restringido al súper admin (CEO) de KYVA.");
      }
      // 5 resets per hour for the CEO, same window as the activation
      // flow. Checked after authorization so a refused caller can
      // never burn the CEO's quota.
      await enforceRateLimit(db, `platform:superadmin_password_reset:${me.id}`, "superadmin_password_reset", 5, 60);
      const target = (await db.select().from(schema.users).where(eq(schema.users.id, args.targetUserId)).limit(1))[0];
      // Generic error on purpose: it never reveals whether the target
      // exists, whether it is an admin, or whether it is the caller.
      if (!target || target.accountType !== "admin" || target.id === me.id) {
        throw new Error("No se pudo restablecer la contraseña de esa cuenta. Revisa la cuenta e inténtalo de nuevo.");
      }
      assertPasswordStrength(args.newPassword, target.email);
      const [updated] = await db
        .update(schema.users)
        .set({ passwordHash: await hashPassword(args.newPassword), mustChangePassword: false })
        .where(eq(schema.users.id, target.id))
        .returning();
      await db.insert(schema.adminAccountEvents).values({
        actorId: me.id, actorName: me.name,
        targetId: target.id, targetName: target.name, targetEmail: target.email, targetUsername: target.username,
        action: "password_reset",
      });
      await logAdminAction(db, {
        actorId: me.id,
        actorName: me.name,
        actorRole: "super_admin",
        action: "admin_password_reset",
        targetType: "admin_account",
        targetId: target.id,
        targetName: `${target.name} (${target.username}) · ${target.email}`,
        detail: "Contraseña de la cuenta de administración restablecida por el CEO. La contraseña anterior dejó de funcionar.",
      });
      await logSecurityEvent(db, target.email, "login_ok");
      await notifyUser(ctx, db, target.id, "account", "El CEO restableció la contraseña de tu cuenta de administración: tu contraseña anterior ya no funciona. Entra con la contraseña nueva que te entregó.", "admin", { kind: "account", subject: "Tu contraseña de KYVA ADMIN cambió", bodyText: "El CEO restableció la contraseña de tu cuenta de administración: tu contraseña anterior ya no funciona. Entra con la contraseña nueva que te entregó." });
      ctx.invalidateQueries();
      return { user: toUser(updated!) };
    },
  }),

  // ---------- Editor en vivo del sitio (solo súper admin / CEO) ----------
  // The CEO edits the public site's content in real time from
  // /ddadmin: change a text (Spanish + English), replace an image
  // (hero photo, trust renders, KUBI, a category cover) or hide a
  // whole home section. Overrides live in `site_content` (one row per
  // edited element; no row = the site shows its original content),
  // every change is logged in `site_content_events`, and any element
  // can be restored to its original with one action. The valid keys
  // are the closed lists below — the client registry (cms.ts) mirrors
  // them with labels and original values. ONLY the super admin may
  // write; reading the overrides is public because every visitor's
  // browser needs them to render the site.

  getSiteContent: defineAction({
    description: "Public live-site content overrides set by the super admin (edited texts, replaced images, hidden home sections). Empty when the CEO has not changed anything: the site then renders its original content.",
    request: z.object({}),
    response: z.object({
      items: z.array(z.object({
        key: z.string(), kind: z.string(), value: z.string(), valueEn: z.string(), imageUrl: z.string(),
      })),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.siteContent);
      const items = [];
      for (const r of rows) {
        items.push({
          key: r.key,
          kind: r.kind,
          value: r.kind === "image" ? "" : r.value,
          valueEn: r.kind === "image" ? "" : r.valueEn,
          imageUrl: r.kind === "image" ? await blobUrl(ctx, r.value) : "",
        });
      }
      return { items };
    },
  }),

  superAdminSiteEditor: defineAction({
    description: "Súper admin (/ddadmin) live site editor state: every current content override (with its resolved image URL and who changed it last) plus the change history. Super admin only.",
    request: z.object({ superAdminId: z.number().int().positive() }),
    response: z.object({
      items: z.array(z.object({
        key: z.string(), kind: z.string(), value: z.string(), valueEn: z.string(), imageUrl: z.string(),
        updatedByName: z.string(), updatedAt: z.string(),
      })),
      events: z.array(z.object({
        id: z.number(), actorName: z.string(), slotKey: z.string(), slotLabel: z.string(),
        action: z.string(), detail: z.string(), createdAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertSuperAdmin(db, args.superAdminId);
      const rows = await db.select().from(schema.siteContent);
      const items = [];
      for (const r of rows) {
        items.push({
          key: r.key,
          kind: r.kind,
          value: r.kind === "image" ? "" : r.value,
          valueEn: r.kind === "image" ? "" : r.valueEn,
          imageUrl: r.kind === "image" ? await blobUrl(ctx, r.value) : "",
          updatedByName: r.updatedByName,
          updatedAt: r.updatedAt.toISOString(),
        });
      }
      const evs = await db.select().from(schema.siteContentEvents).orderBy(desc(schema.siteContentEvents.id)).limit(60);
      return {
        items,
        events: evs.map((e) => ({
          id: e.id, actorName: e.actorName, slotKey: e.slotKey, slotLabel: e.slotLabel,
          action: e.action, detail: e.detail, createdAt: e.createdAt.toISOString(),
        })),
      };
    },
  }),

  superAdminSetSiteText: defineAction({
    description: "Súper admin only: replaces a public site text (hero headline words, subtitles, section titles, footer slogan, plans/support headings) in Spanish and English. The change is live for every visitor immediately and is recorded in the editor history.",
    request: z.object({
      superAdminId: z.number().int().positive(),
      key: z.string().trim().min(1).max(80),
      label: z.string().trim().max(120).default(""),
      valueEs: z.string().trim().max(600),
      valueEn: z.string().trim().max(600),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const me = await assertSuperAdmin(db, args.superAdminId);
      if (!SITE_TEXT_KEYS.includes(args.key)) throw new Error("Ese texto no es editable desde el editor en vivo.");
      if (!args.valueEs && !args.valueEn) {
        throw new Error("Escribe el texto nuevo en al menos un idioma, o usa «Restaurar original» para volver al texto de fábrica.");
      }
      await upsertSiteContent(db, args.key, "text", args.valueEs, args.valueEn, me);
      await logSiteContentEvent(db, me, args.key, args.label, "text", args.valueEs.slice(0, 140));
      await logAdminAction(db, {
        actorId: me.id,
        actorName: me.name,
        actorRole: "super_admin",
        action: "site_text",
        targetType: "site_content",
        targetId: 0,
        targetName: args.label || args.key,
        detail: args.valueEs.slice(0, 140),
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  superAdminSetSiteImage: defineAction({
    description: "Súper admin only: replaces a public site image (hero photo, KYVA VERIFIED shield render, app phone render, KUBI or a category cover) with an uploaded JPG/PNG/WebP stored as an owned blob. Live for every visitor immediately and recorded in the editor history.",
    request: z.object({
      superAdminId: z.number().int().positive(),
      key: z.string().trim().min(1).max(80),
      label: z.string().trim().max(120).default(""),
      dataBase64: z.string().min(100).max(8_000_000),
      mimeType: z.string().max(40),
    }),
    response: z.object({ imageUrl: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const me = await assertSuperAdmin(db, args.superAdminId);
      if (!SITE_IMAGE_KEYS.includes(args.key)) throw new Error("Esa imagen no es editable desde el editor en vivo.");
      const bytes = decodeImageUpload(args.dataBase64, args.mimeType);
      const key = unguessableBlobKey("site", args.superAdminId, args.key.replace(/[^a-z0-9.-]+/gi, "-"));
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      await upsertSiteContent(db, args.key, "image", key, "", me);
      await logSiteContentEvent(db, me, args.key, args.label, "image", "Imagen reemplazada");
      await logAdminAction(db, {
        actorId: me.id,
        actorName: me.name,
        actorRole: "super_admin",
        action: "site_image",
        targetType: "site_content",
        targetId: 0,
        targetName: args.label || args.key,
        detail: "Imagen reemplazada",
      });
      ctx.invalidateQueries();
      return { imageUrl: await blobUrl(ctx, key) };
    },
  }),

  superAdminSetSiteVisibility: defineAction({
    description: "Súper admin only: hides or shows a whole home-page section (photo strip, KYVA CONNECTS, category rails, trust universe, FAQ, support, final CTA…) in real time. Hidden sections disappear for every visitor until the CEO shows them again.",
    request: z.object({
      superAdminId: z.number().int().positive(),
      key: z.string().trim().min(1).max(80),
      label: z.string().trim().max(120).default(""),
      hidden: z.boolean(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const me = await assertSuperAdmin(db, args.superAdminId);
      if (!SITE_BLOCK_KEYS.includes(args.key)) throw new Error("Esa sección no se puede ocultar desde el editor en vivo.");
      if (args.hidden) {
        await upsertSiteContent(db, args.key, "block", "hidden", "", me);
      } else {
        await db.delete(schema.siteContent).where(eq(schema.siteContent.key, args.key));
      }
      await logSiteContentEvent(db, me, args.key, args.label, args.hidden ? "hidden" : "shown", args.hidden ? "Sección oculta" : "Sección visible de nuevo");
      await logAdminAction(db, {
        actorId: me.id,
        actorName: me.name,
        actorRole: "super_admin",
        action: args.hidden ? "site_hidden" : "site_shown",
        targetType: "site_content",
        targetId: 0,
        targetName: args.label || args.key,
        detail: args.hidden ? "Sección oculta" : "Sección visible de nuevo",
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  superAdminRestoreSiteContent: defineAction({
    description: "Súper admin only: removes one live-editor override (text, image or hidden section) so the element returns to its original content. Recorded in the editor history.",
    request: z.object({
      superAdminId: z.number().int().positive(),
      key: z.string().trim().min(1).max(80),
      label: z.string().trim().max(120).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const me = await assertSuperAdmin(db, args.superAdminId);
      if (!SITE_TEXT_KEYS.includes(args.key) && !SITE_IMAGE_KEYS.includes(args.key) && !SITE_BLOCK_KEYS.includes(args.key)) {
        throw new Error("Ese elemento no pertenece al editor en vivo.");
      }
      await db.delete(schema.siteContent).where(eq(schema.siteContent.key, args.key));
      await logSiteContentEvent(db, me, args.key, args.label, "restored", "Volvió al contenido original");
      await logAdminAction(db, {
        actorId: me.id,
        actorName: me.name,
        actorRole: "super_admin",
        action: "site_restored",
        targetType: "site_content",
        targetId: 0,
        targetName: args.label || args.key,
        detail: "Volvió al contenido original",
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  // ---------- KYVA STORIES: casos de éxito ----------

  listSuccessStories: defineAction({
    description: "KYVA STORIES feed: published success cases (vertical videos, images, PDF documents and text cases) from real professionals, newest first, optionally filtered by category or media type. Flagged/blocked content never appears here.",
    request: z.object({
      viewerId: z.number().int().min(0).default(0),
      category: z.string().trim().max(60).default(""),
      mediaType: z.enum(["", "video", "image", "pdf", "text"]).default(""),
      // When > 0, only this author's published cases — the "Casos de
      // éxito" section inside that professional's detail page.
      authorUserId: z.number().int().min(0).default(0),
    }),
    response: z.object({ stories: z.array(storyShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      await seedSuccessStories(db, ctx);
      let rows = await db
        .select()
        .from(schema.successStories)
        .where(eq(schema.successStories.status, "published"))
        .orderBy(desc(schema.successStories.id));
      // Suspended authors leave every public surface: their published
      // cases leave the feed too (they return if the account is
      // reactivated — nothing is deleted).
      const storyUsers = await db.select().from(schema.users);
      const suspendedIds = new Set(storyUsers.filter((u) => u.status === "suspended").map((u) => u.id));
      rows = rows.filter((s) => !suspendedIds.has(s.userId));
      if (args.authorUserId > 0) rows = rows.filter((s) => s.userId === args.authorUserId);
      if (args.category) rows = rows.filter((s) => s.category === args.category);
      if (args.mediaType) rows = rows.filter((s) => s.mediaType === args.mediaType);
      const stories = await Promise.all(rows.slice(0, 60).map((s) => toStory(db, ctx, s, args.viewerId)));
      return { stories };
    },
  }),

  getSuccessStory: defineAction({
    description: "One success case for its detail page (the mini landing page of the case): full text, topic, provider, document and live view/like counters. Published cases are public; a non-published case is only returned to its owner or to KYVA ADMIN.",
    request: z.object({
      storyId: z.number().int().positive(),
      viewerId: z.number().int().min(0).default(0),
    }),
    response: z.object({ story: storyShape.nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      await seedSuccessStories(db, ctx);
      const row = (await db.select().from(schema.successStories).where(eq(schema.successStories.id, args.storyId)).limit(1))[0];
      if (!row) return { story: null };
      // A suspended author's case is not public either: only the owner
      // or KYVA ADMIN can still open it, exactly like an unpublished one.
      const author = (await db.select().from(schema.users).where(eq(schema.users.id, row.userId)).limit(1))[0];
      const authorSuspended = author?.status === "suspended";
      if (row.status !== "published" || authorSuspended) {
        const viewer = args.viewerId > 0
          ? (await db.select().from(schema.users).where(eq(schema.users.id, args.viewerId)).limit(1))[0]
          : undefined;
        const canSee = row.userId === args.viewerId || viewer?.accountType === "admin";
        if (!canSee) return { story: null };
      }
      return { story: await toStory(db, ctx, row, args.viewerId) };
    },
  }),

  createSuccessStory: defineAction({
    description: "Publishes a professional's success case (video, image, PDF or text), optionally with a PDF document attached, after the automatic moderation gate: file signature/size checks, an illegal-content blocklist and AI classification of the text (plus vision checks on images and video poster frames). Blocked content is rejected outright; doubtful content is stored hidden as 'flagged' for KYVA ADMIN review; clean content is published immediately.",
    request: z.object({
      userId: z.number().int().positive(),
      title: z.string().trim().min(5, "El título necesita al menos 5 caracteres.").max(120),
      description: z.string().trim().max(2000).default(""),
      category: z.string().trim().max(60).default(""),
      clientLabel: z.string().trim().max(80).default(""),
      resultText: z.string().trim().max(160).default(""),
      contractId: z.number().int().min(0).default(0),
      // Client tagged in the case: must be the client of one of the
      // author's COMPLETED contracts (0 = no tag). The tagged client is
      // notified with a direct link to the case, and the case shows the
      // tag. Tagging is consent to appear: only real past clients.
      taggedClientId: z.number().int().min(0).default(0),
      mediaType: z.enum(["video", "image", "pdf", "text"]),
      media: z.object({
        dataBase64: z.string().min(100).max(42_000_000),
        mimeType: z.string().min(3).max(80),
        fileName: z.string().max(160).default(""),
      }).optional(),
      thumb: z.object({
        dataBase64: z.string().min(100).max(9_000_000),
        mimeType: z.string().min(3).max(80),
      }).optional(),
      // Optional PDF attached to the case (the supporting document:
      // contract, report, certificate…). Independent of the main
      // media, so a video case can carry its document too; the mini
      // landing embeds it whenever it exists.
      document: z.object({
        dataBase64: z.string().min(100).max(42_000_000),
        mimeType: z.string().min(3).max(80),
        fileName: z.string().max(160).default(""),
      }).optional(),
    }),
    response: z.object({
      id: z.number(),
      status: z.string(),
      moderationStatus: z.string(),
      moderationReason: z.string(),
    }),
    privileged: [HostContracts.readResendEnv],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "success_story", 10, 60);
      const prof = (await db.select().from(schema.profiles).where(eq(schema.profiles.userId, args.userId)).limit(1))[0];
      if (!prof) throw new Error("Para publicar casos de éxito primero crea tu perfil profesional: los casos se muestran con tu perfil.");
      if (args.contractId > 0) {
        const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1))[0];
        if (!c || c.professionalId !== args.userId) throw new Error("Esa contratación no es tuya: solo puedes vincular casos de tus propias contrataciones.");
      }
      // Tag validation: the tagged client must be the client of one of
      // the author's COMPLETED contracts (and, when a contract is
      // linked, the client of THAT contract). A tag is a public
      // credit — it can only name a real past client, never a stranger.
      let taggedClient: typeof schema.users.$inferSelect | undefined;
      if (args.taggedClientId > 0) {
        const completed = await db
          .select()
          .from(schema.contracts)
          .where(and(eq(schema.contracts.professionalId, args.userId), eq(schema.contracts.clientId, args.taggedClientId), eq(schema.contracts.status, "completed")));
        if (completed.length === 0) throw new Error("Solo puedes etiquetar a un cliente de una de tus contrataciones completadas.");
        if (args.contractId > 0 && completed.every((c) => c.id !== args.contractId)) {
          throw new Error("La persona etiquetada no es la clienta o el cliente de la contratación vinculada al caso.");
        }
        taggedClient = (await db.select().from(schema.users).where(eq(schema.users.id, args.taggedClientId)).limit(1))[0];
        if (!taggedClient || taggedClient.status !== "active") throw new Error("La persona etiquetada ya no tiene una cuenta activa.");
      }
      if (args.mediaType !== "text" && !args.media) {
        throw new Error(args.mediaType === "video" ? "Falta el video del caso." : args.mediaType === "pdf" ? "Falta el documento PDF del caso." : "Falta la imagen del caso.");
      }
      // --- Moderation layer 2+3 (text, then media vision) ---
      // The attached document's file name passes the same text gate.
      let verdict = await moderateStoryText(ctx, {
        title: args.title, description: args.description, resultText: args.resultText,
        clientLabel: args.clientLabel, fileName: args.media?.fileName ?? args.document?.fileName ?? "",
      });
      let mediaBytes: Uint8Array | null = null;
      let thumbBytes: Uint8Array | null = null;
      let docBytes: Uint8Array | null = null;
      if (args.mediaType === "image" && args.media) {
        mediaBytes = decodeImageUpload(args.media.dataBase64, args.media.mimeType);
        verdict = stricterVerdict(verdict, await moderateStoryImage(ctx, args.media, args.title));
      } else if (args.mediaType === "video" && args.media) {
        mediaBytes = decodeVideoUpload(args.media.dataBase64, args.media.mimeType);
        if (args.thumb) {
          thumbBytes = decodeImageUpload(args.thumb.dataBase64, args.thumb.mimeType);
          verdict = stricterVerdict(verdict, await moderateStoryImage(ctx, args.thumb, args.title));
        }
      } else if (args.mediaType === "pdf" && args.media) {
        mediaBytes = decodePdfUpload(args.media.dataBase64, args.media.mimeType);
        if (args.thumb) {
          thumbBytes = decodeImageUpload(args.thumb.dataBase64, args.thumb.mimeType);
          verdict = stricterVerdict(verdict, await moderateStoryImage(ctx, args.thumb, args.title));
        }
      }
      // The attached document goes through the same file layer
      // (signature + size) as a document-type case's media. On a
      // document-type case the media already IS the PDF, so an extra
      // attachment is redundant and ignored.
      if (args.document && args.mediaType !== "pdf") {
        docBytes = decodePdfUpload(args.document.dataBase64, args.document.mimeType);
      }
      if (verdict.status === "blocked") {
        await db.insert(schema.abuseEvents).values({ actorKey: `user:${args.userId}`, kind: "story_blocked", blocked: true });
        throw new Error(verdict.reason);
      }
      // --- Storage (only after the gate, never before) ---
      let mediaBlobKey = "";
      let thumbBlobKey = "";
      let docBlobKey = "";
      if (mediaBytes && args.media) {
        mediaBlobKey = unguessableBlobKey("stories", args.userId, "media");
        await ctx.blobs.put(mediaBlobKey, mediaBytes, { contentType: args.media.mimeType });
      }
      if (thumbBytes && args.thumb) {
        thumbBlobKey = unguessableBlobKey("stories", args.userId, "thumb");
        await ctx.blobs.put(thumbBlobKey, thumbBytes, { contentType: args.thumb.mimeType });
      }
      if (docBytes && args.document) {
        docBlobKey = unguessableBlobKey("stories", args.userId, "doc");
        await ctx.blobs.put(docBlobKey, docBytes, { contentType: args.document.mimeType });
      }
      const [row] = await db
        .insert(schema.successStories)
        .values({
          userId: args.userId,
          profileId: prof.id,
          contractId: args.contractId > 0 ? args.contractId : null,
          taggedClientId: args.taggedClientId > 0 ? args.taggedClientId : null,
          title: args.title,
          description: args.description,
          category: args.category || prof.category,
          clientLabel: args.clientLabel,
          resultText: args.resultText,
          mediaType: args.mediaType,
          mediaBlobKey,
          mediaMime: args.media?.mimeType ?? "",
          docBlobKey,
          thumbBlobKey,
          status: verdict.status === "flagged" ? "flagged" : "published",
          moderationStatus: verdict.status,
          moderationReason: verdict.reason,
        })
        .returning({ id: schema.successStories.id });
      if (verdict.status === "flagged") {
        const admins = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin"));
        for (const a of admins) {
          await notify(db, a.id, "moderation", `Un caso de éxito quedó en revisión por la moderación automática: “${args.title}”. Revísalo en KYVA STORIES → Moderación.`, "admin");
        }
      }
      // Tag notification: only when the case is actually PUBLISHED.
      // A flagged case notifies its tagged client when KYVA ADMIN
      // approves it (reviewSuccessStory), never while it is hidden.
      const storyUser = (await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1))[0];
      if (taggedClient && verdict.status !== "flagged") {
        await notifyUser(ctx, db, taggedClient.id, "story_tag", `${storyUser?.name ?? "Un profesional"} te etiquetó en su caso de éxito “${args.title}”: míralo en KYVA STORIES.`, `story:${row!.id}`, { kind: "story_tag", subject: "Te etiquetaron en un caso de éxito en KYVA", bodyText: `${storyUser?.name ?? "Un profesional"} te etiquetó en su caso de éxito “${args.title}”: míralo en KYVA STORIES.` });
      }
      await notifyKyvaForm(ctx, db, {
        form: "success_story",
        sourceId: row!.id,
        subject: `[KYVA] Caso de éxito nuevo: “${args.title}” (${verdict.status === "flagged" ? "en revisión" : "publicado"})`,
        bodyText: [
          "Un profesional publicó un caso de éxito en KYVA STORIES.",
          "",
          `Autor: ${storyUser?.name ?? ""} (${storyUser?.email ?? ""})`,
          `Título: ${args.title}`,
          `Categoría: ${args.category} · Medio: ${args.mediaType}`,
          `Moderación automática: ${verdict.status}${verdict.reason ? ` — ${verdict.reason}` : ""}`,
          "",
          "Descripción:",
          args.description || "—",
        ].join("\n"),
        replyTo: storyUser?.email,
      });
      ctx.invalidateQueries();
      return { id: row!.id, status: verdict.status === "flagged" ? "flagged" : "published", moderationStatus: verdict.status, moderationReason: verdict.reason };
    },
  }),

  toggleStoryLike: defineAction({
    description: "Likes or unlikes a published success case. One like per account.",
    request: z.object({ userId: z.number().int().positive(), storyId: z.number().int().positive() }),
    response: z.object({ liked: z.boolean(), likesCount: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      const story = (await db.select().from(schema.successStories).where(eq(schema.successStories.id, args.storyId)).limit(1))[0];
      if (!story || story.status !== "published") throw new Error("Caso no encontrado.");
      if (await isSuspended(db, story.userId)) throw new Error("El autor de este caso está suspendido: no se puede interactuar con su contenido mientras su cuenta siga suspendida.");
      const mine = await db.select().from(schema.successStoryLikes).where(and(eq(schema.successStoryLikes.storyId, args.storyId), eq(schema.successStoryLikes.userId, args.userId)));
      let liked: boolean;
      if (mine.length > 0) {
        await db.delete(schema.successStoryLikes).where(eq(schema.successStoryLikes.id, mine[0]!.id));
        liked = false;
      } else {
        await db.insert(schema.successStoryLikes).values({ storyId: args.storyId, userId: args.userId });
        liked = true;
      }
      const all = await db.select({ id: schema.successStoryLikes.id }).from(schema.successStoryLikes).where(eq(schema.successStoryLikes.storyId, args.storyId));
      ctx.invalidateQueries();
      return { liked, likesCount: all.length };
    },
  }),

  recordStoryView: defineAction({
    description: "Counts one view of a published success case (called by the feed when a case becomes visible).",
    request: z.object({ storyId: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const story = (await db.select().from(schema.successStories).where(eq(schema.successStories.id, args.storyId)).limit(1))[0];
      if (story && story.status === "published") {
        // A suspended author's story never counts views: the counter
        // must not move while the account is invisible.
        if (await isSuspended(db, story.userId)) throw new Error("El autor de este caso está suspendido.");
        await db.update(schema.successStories).set({ viewsCount: story.viewsCount + 1 }).where(eq(schema.successStories.id, story.id));
      }
      return { ok: true as const };
    },
  }),

  mySuccessStories: defineAction({
    description: "The professional's own success cases in every state (published, flagged for review, rejected) with their moderation reasons.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({ stories: z.array(storyShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.successStories).where(eq(schema.successStories.userId, args.userId)).orderBy(desc(schema.successStories.id));
      const stories = await Promise.all(rows.map((s) => toStory(db, ctx, s, args.userId)));
      return { stories };
    },
  }),

  deleteSuccessStory: defineAction({
    description: "Deletes a success case: its owner, or KYVA ADMIN as moderation.",
    request: z.object({ userId: z.number().int().positive(), storyId: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const story = (await db.select().from(schema.successStories).where(eq(schema.successStories.id, args.storyId)).limit(1))[0];
      if (!story) throw new Error("Caso no encontrado.");
      const me = (await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1))[0];
      const isAdmin = me?.accountType === "admin";
      if (story.userId !== args.userId && !isAdmin) throw new Error("Solo puedes eliminar tus propios casos de éxito.");
      await db.delete(schema.successStoryLikes).where(eq(schema.successStoryLikes.storyId, story.id));
      await db.delete(schema.successStories).where(eq(schema.successStories.id, story.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  adminStoryQueue: defineAction({
    description: "KYVA ADMIN moderation queue for KYVA STORIES: success cases the automatic gate flagged for human review, with the gate's reason. Admin accounts only (the super admin included).",
    request: z.object({ adminId: z.number().int().positive() }),
    response: z.object({ stories: z.array(storyShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = (await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1))[0];
      if (!admin || admin.accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const rows = await db.select().from(schema.successStories).where(eq(schema.successStories.status, "flagged")).orderBy(desc(schema.successStories.id));
      const stories = await Promise.all(rows.map((s) => toStory(db, ctx, s, args.adminId)));
      return { stories };
    },
  }),

  adminModerateStory: defineAction({
    description: "KYVA ADMIN decides a flagged success case: approve publishes it in the feed; reject hides it permanently. The provider is notified either way. Admin accounts only.",
    request: z.object({
      adminId: z.number().int().positive(),
      storyId: z.number().int().positive(),
      decision: z.enum(["approved", "rejected"]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const admin = (await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1))[0];
      if (!admin || admin.accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const story = (await db.select().from(schema.successStories).where(eq(schema.successStories.id, args.storyId)).limit(1))[0];
      if (!story || story.status !== "flagged") throw new Error("Este caso ya no está en revisión.");
      if (args.decision === "approved") {
        await db.update(schema.successStories).set({ status: "published", moderationStatus: "passed", moderationReason: "" }).where(eq(schema.successStories.id, story.id));
        await notifyUser(ctx, db, story.userId, "moderation", `KYVA ADMIN aprobó tu caso de éxito “${story.title}”: ya está publicado en KYVA STORIES.`, `story:${story.id}`, { kind: "moderation", subject: "Tu caso de éxito en KYVA", bodyText: `KYVA ADMIN aprobó tu caso de éxito “${story.title}”: ya está publicado en KYVA STORIES.` });
        // A flagged case notifies its tagged client only now, when it
        // is actually visible — never while hidden in review.
        if (story.taggedClientId) {
          const author = (await db.select().from(schema.users).where(eq(schema.users.id, story.userId)).limit(1))[0];
          await notifyUser(ctx, db, story.taggedClientId, "story_tag", `${author?.name ?? "Un profesional"} te etiquetó en su caso de éxito “${story.title}”: míralo en KYVA STORIES.`, `story:${story.id}`, { kind: "story_tag", subject: "Te etiquetaron en un caso de éxito en KYVA", bodyText: `${author?.name ?? "Un profesional"} te etiquetó en su caso de éxito “${story.title}”: míralo en KYVA STORIES.` });
        }
      } else {
        await db.update(schema.successStories).set({ status: "rejected", moderationStatus: "blocked", moderationReason: story.moderationReason || "Rechazado por KYVA ADMIN en revisión manual." }).where(eq(schema.successStories.id, story.id));
        await notifyUser(ctx, db, story.userId, "moderation", `KYVA ADMIN no aprobó tu caso de éxito “${story.title}”. Motivo de la moderación automática: ${story.moderationReason || "contenido no apto para el feed"}.`, `story:${story.id}`, { kind: "moderation", subject: "Tu caso de éxito en KYVA", bodyText: `KYVA ADMIN no aprobó tu caso de éxito “${story.title}”. Motivo de la moderación automática: ${story.moderationReason || "contenido no apto para el feed"}.` });
      }
      await logAdminAction(db, {
        actorId: admin.id,
        actorName: admin.name,
        actorRole: "admin",
        action: args.decision === "approved" ? "story_approved" : "story_rejected",
        targetType: "success_story",
        targetId: story.id,
        targetName: story.title,
        detail: args.decision === "approved" ? "Caso publicado en KYVA STORIES." : "Caso rechazado en revisión manual.",
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  startCall: defineAction({
    description: "Starts a KYVA CONNECT voice or video call inside a conversation the caller may write in (the same access rule as messages). Creates the ringing call, its card in the thread and a notification for the other participant. The media itself then flows directly between the two browsers over WebRTC; the server only relays signaling.",
    request: z.object({
      conversationId: z.number().int().positive(),
      userId: z.number().int().positive(),
      kind: z.enum(["audio", "video"]),
      // E2EE ciphertext of the call card's label, like every other
      // card body in KYVA CONNECT.
      body: z.string().trim().min(1).max(2000),
    }),
    response: z.object({
      callId: z.number(),
      otherId: z.number(),
      otherName: z.string(),
      otherAvatarUrl: z.string(),
      contractId: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const conv = await assertCanSendMessage(db, args.conversationId, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "start_call", 10, 60);
      // One live call per conversation: expire stale rings first,
      // then refuse a second simultaneous call.
      const existing = await db
        .select()
        .from(schema.calls)
        .where(and(eq(schema.calls.conversationId, conv.id), inArray(schema.calls.status, ["ringing", "active"])));
      for (const c of existing) {
        const fresh = await expireStaleCall(db, c);
        if (fresh.status === "ringing" || fresh.status === "active") {
          throw new Error("Ya hay una llamada en curso en esta conversación.");
        }
      }
      const otherId = conv.clientId === args.userId ? conv.professionalId : conv.clientId;
      const contractId = await resolveCallContractId(db, conv);
      const [call] = await db
        .insert(schema.calls)
        .values({ conversationId: conv.id, contractId, callerId: args.userId, calleeId: otherId, kind: args.kind, status: "ringing" })
        .returning();
      const [msg] = await db
        .insert(schema.messages)
        .values({
          conversationId: conv.id,
          senderId: args.userId,
          body: args.body,
          kind: "call",
          payload: JSON.stringify({ callId: call!.id, callKind: args.kind, outcome: "ringing", durationSec: 0, conferenceId: 0, contractId: contractId ?? 0 }),
        })
        .returning({ id: schema.messages.id });
      // A call card is a new message too: it reopens an archived or
      // deleted chat for both sides, or the callee would never see it.
      await reopenConversation(db, conv.id);
      await db.update(schema.calls).set({ messageId: msg!.id }).where(eq(schema.calls.id, call!.id));
      const other = (await db.select().from(schema.users).where(eq(schema.users.id, otherId)).limit(1))[0];
      await notify(db, otherId, "call", args.kind === "video" ? "Te están llamando por video en KYVA CONNECT." : "Te están llamando por voz en KYVA CONNECT.", `chat:${args.conversationId}`);
      ctx.invalidateQueries();
      return {
        callId: call!.id,
        otherId,
        otherName: other?.name ?? "",
        otherAvatarUrl: other ? await blobUrl(ctx, other.avatarBlobKey) : "",
        contractId: contractId ?? 0,
      };
    },
  }),

  getIncomingCall: defineAction({
    description: "Returns the user's one live KYVA CONNECT call (ringing or active, in either direction) with the other participant's name and avatar, or null. The chat polls this so an incoming call surfaces wherever the conversation list is open, and a call in progress can be rejoined after a reload.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({
      call: z
        .object({
          callId: z.number(),
          conversationId: z.number(),
          contractId: z.number(),
          kind: z.string(),
          status: z.string(),
          iAmCaller: z.boolean(),
          otherId: z.number(),
          otherName: z.string(),
          otherAvatarUrl: z.string(),
        })
        .nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.calls)
        .where(
          and(
            or(eq(schema.calls.callerId, args.userId), eq(schema.calls.calleeId, args.userId)),
            inArray(schema.calls.status, ["ringing", "active"]),
          ),
        )
        .orderBy(desc(schema.calls.id));
      for (const row of rows) {
        const call = await expireStaleCall(db, row);
        if (call.status !== "ringing" && call.status !== "active") continue;
        // A ringing call only rings for its callee; the caller already
        // has (or had) the call screen open on their own device.
        if (call.status === "ringing" && call.callerId === args.userId) continue;
        const otherId = call.callerId === args.userId ? call.calleeId : call.callerId;
        const other = (await db.select().from(schema.users).where(eq(schema.users.id, otherId)).limit(1))[0];
        return {
          call: {
            callId: call.id,
            conversationId: call.conversationId,
            contractId: call.contractId ?? 0,
            kind: call.kind,
            status: call.status,
            iAmCaller: call.callerId === args.userId,
            otherId,
            otherName: other?.name ?? "",
            otherAvatarUrl: other ? await blobUrl(ctx, other.avatarBlobKey) : "",
          },
        };
      }
      return { call: null };
    },
  }),

  callSync: defineAction({
    description: "The call screen's heartbeat: returns the call's current status and every signaling envelope (SDP / ICE / bye) newer than the client's cursor. Both participants poll it about once a second while a call is ringing or live.",
    request: z.object({
      callId: z.number().int().positive(),
      userId: z.number().int().positive(),
      afterSignalId: z.number().int().min(0).default(0),
    }),
    response: z.object({
      status: z.string(),
      startedAt: z.string(),
      durationSec: z.number(),
      signals: z.array(
        z.object({
          id: z.number(),
          senderId: z.number(),
          mine: z.boolean(),
          type: z.string(),
          payload: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const call = await expireStaleCall(db, await loadCallFor(db, args.callId, args.userId));
      const sigs = await db
        .select()
        .from(schema.callSignals)
        .where(and(eq(schema.callSignals.callId, call.id), sql`${schema.callSignals.id} > ${args.afterSignalId}`))
        .orderBy(schema.callSignals.id);
      return {
        status: call.status,
        startedAt: call.startedAt ? call.startedAt.toISOString() : "",
        durationSec: call.durationSec,
        signals: sigs.map((s) => ({ id: s.id, senderId: s.senderId, mine: s.senderId === args.userId, type: s.type, payload: s.payload })),
      };
    },
  }),

  sendCallSignal: defineAction({
    description: "Stores one WebRTC signaling envelope (SDP offer/answer, an ICE candidate, a bye, or a finalized transcript segment a participant who opted into transcription shares so the conference summary can cover both speakers) for the other participant of the call to pick up on their next sync. The server forwards it verbatim and never sees call media.",
    request: z.object({
      callId: z.number().int().positive(),
      userId: z.number().int().positive(),
      type: z.enum(["offer", "answer", "ice", "bye", "transcript"]),
      payload: z.string().max(60000),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const call = await loadCallFor(db, args.callId, args.userId);
      if ((call.status === "ended" || call.status === "missed" || call.status === "rejected" || call.status === "cancelled") && args.type !== "bye") {
        throw new Error("La llamada ya terminó.");
      }
      await db.insert(schema.callSignals).values({ callId: call.id, senderId: args.userId, type: args.type, payload: args.payload });
      return { ok: true as const };
    },
  }),

  respondCall: defineAction({
    description: "The callee answers a ringing KYVA CONNECT call: accept moves it to active and starts its clock; reject ends it before it starts. The thread's call card follows the outcome.",
    request: z.object({
      callId: z.number().int().positive(),
      userId: z.number().int().positive(),
      accept: z.boolean(),
    }),
    response: z.object({ status: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const call = await loadCallFor(db, args.callId, args.userId);
      if (call.calleeId !== args.userId) throw new Error("Solo quien recibe la llamada puede responderla.");
      if (call.status !== "ringing") return { status: call.status };
      const now = new Date();
      if (args.accept) {
        await db.update(schema.calls).set({ status: "active", startedAt: now, updatedAt: now }).where(eq(schema.calls.id, call.id));
        await syncCallCard(db, { ...call, status: "active", startedAt: now, updatedAt: now });
        return { status: "active" };
      }
      await db.update(schema.calls).set({ status: "rejected", endedAt: now, updatedAt: now }).where(eq(schema.calls.id, call.id));
      await syncCallCard(db, { ...call, status: "rejected", endedAt: now, updatedAt: now });
      ctx.invalidateQueries();
      return { status: "rejected" };
    },
  }),

  endCall: defineAction({
    description: "Ends a KYVA CONNECT call from either side: a ringing call the caller hangs up is cancelled, an active call closes with its real duration, and the thread's call card is updated. A bye envelope is left for the other device so both screens close together.",
    request: z.object({
      callId: z.number().int().positive(),
      userId: z.number().int().positive(),
    }),
    response: z.object({ status: z.string(), durationSec: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const call = await expireStaleCall(db, await loadCallFor(db, args.callId, args.userId));
      if (call.status === "ended" || call.status === "missed" || call.status === "rejected" || call.status === "cancelled" || call.status === "failed") {
        return { status: call.status, durationSec: call.durationSec };
      }
      const now = new Date();
      const status = call.status === "ringing" ? (call.callerId === args.userId ? "cancelled" : "rejected") : "ended";
      const durationSec = call.startedAt ? Math.max(0, Math.round((now.getTime() - call.startedAt.getTime()) / 1000)) : 0;
      await db
        .update(schema.calls)
        .set({ status, endedAt: now, durationSec, updatedAt: now })
        .where(eq(schema.calls.id, call.id));
      await db.insert(schema.callSignals).values({ callId: call.id, senderId: args.userId, type: "bye", payload: "" });
      await syncCallCard(db, { ...call, status, endedAt: now, durationSec, updatedAt: now });
      ctx.invalidateQueries();
      return { status, durationSec };
    },
  }),

  finishCallSummary: defineAction({
    description: "Files a call's conference on its contract: KYVA's AI reads what the caller's device heard (the live transcription) or the participant's own notes and writes the structured summary — what was discussed, agreements, decisions and next steps — as a Conferencias record both parties can read in the contract. One conference per call; a repeat call returns the one already filed. The summary only uses what the source text says.",
    request: z.object({
      callId: z.number().int().positive(),
      userId: z.number().int().positive(),
      sourceText: z.string().trim().min(20).max(20000),
      sourceKind: z.enum(["transcript", "notes"]),
    }),
    response: z.object({
      conferenceId: z.number(),
      contractId: z.number(),
      summary: z.string(),
      agreements: z.array(z.string()),
      decisions: z.array(z.string()),
      nextSteps: z.array(z.string()),
      topics: z.array(z.string()),
      durationSec: z.number(),
      kind: z.string(),
      sourceKind: z.string(),
      createdAt: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const call = await loadCallFor(db, args.callId, args.userId);
      const existing = (await db.select().from(schema.conferences).where(eq(schema.conferences.callId, call.id)).limit(1))[0];
      if (existing) return conferenceView(existing);
      if (call.status === "ringing" || call.status === "active") {
        throw new Error("La llamada todavía no termina: el resumen se genera al colgar.");
      }
      const summarySchema = z.object({
        summary: z.string(),
        agreements: z.array(z.string()),
        decisions: z.array(z.string()),
        nextSteps: z.array(z.string()),
        topics: z.array(z.string()),
      });
      let out: z.infer<typeof summarySchema>;
      try {
        out = await ctx.inference.complete(
          `Eres el asistente de KYVA AGENCY. Acaba de terminar una ${call.kind === "video" ? "videollamada" : "llamada de voz"} entre un cliente y un profesional dentro de la plataforma. ` +
            `Con SOLO lo que dice el texto fuente (la transcripción automática de la llamada — con los turnos de cada participante etiquetados cuando ambos activaron la transcripción en su dispositivo — o las notas de quien genera el resumen), escribe el resumen de la conferencia. ` +
            `summary: un párrafo breve y claro de lo que se habló. agreements: acuerdos concretos alcanzados (lista vacía si no hubo). ` +
            `decisions: decisiones tomadas. nextSteps: próximos pasos y responsables si se mencionan. topics: temas tratados, en frases cortas. ` +
            `No inventes nombres, montos, fechas ni compromisos que el texto no diga. Escribe en español. Texto fuente: """${args.sourceText}"""`,
          { schema: summarySchema },
        );
      } catch {
        // Deterministic fallback: the opening of the source text as
        // the summary, no invented structure.
        const clean = args.sourceText.replace(/\s+/g, " ").trim();
        out = { summary: clean.slice(0, 600), agreements: [], decisions: [], nextSteps: [], topics: [] };
      }
      const cleanList = (xs: string[]) => xs.map((x) => x.trim()).filter((x) => x.length > 0).slice(0, 12);
      const otherId = call.callerId === args.userId ? call.calleeId : call.callerId;
      const [conf] = await db
        .insert(schema.conferences)
        .values({
          callId: call.id,
          contractId: call.contractId,
          conversationId: call.conversationId,
          createdById: args.userId,
          otherId,
          kind: call.kind,
          durationSec: call.durationSec,
          sourceText: args.sourceText,
          sourceKind: args.sourceKind,
          summary: out.summary.trim().slice(0, 4000),
          agreements: JSON.stringify(cleanList(out.agreements)),
          decisions: JSON.stringify(cleanList(out.decisions)),
          nextSteps: JSON.stringify(cleanList(out.nextSteps)),
          topics: JSON.stringify(cleanList(out.topics)),
        })
        .returning();
      await syncCallCard(db, call, conf!.id);
      await notifyUser(ctx, db, otherId, "conference", call.contractId
          ? "El resumen de su llamada ya quedó guardado en el contrato, en la sección Conferencias."
          : "El resumen de su llamada ya quedó guardado en la conversación de KYVA CONNECT.", "", { kind: "conference", subject: "Resumen de tu llamada en KYVA CONNECT", bodyText: call.contractId
          ? "El resumen de su llamada ya quedó guardado en el contrato, en la sección Conferencias."
          : "El resumen de su llamada ya quedó guardado en la conversación de KYVA CONNECT." });
      ctx.invalidateQueries();
      return conferenceView(conf!);
    },
  }),

  listConferences: defineAction({
    description: "Lists a contract's Conferencias: every call held under it with its AI summary, agreements, decisions and next steps. Only the contract's own client and professional can read them.",
    request: z.object({
      contractId: z.number().int().positive(),
      userId: z.number().int().positive(),
    }),
    response: z.object({
      conferences: z.array(
        z.object({
          conferenceId: z.number(),
          contractId: z.number(),
          summary: z.string(),
          agreements: z.array(z.string()),
          decisions: z.array(z.string()),
          nextSteps: z.array(z.string()),
          topics: z.array(z.string()),
          durationSec: z.number(),
          kind: z.string(),
          sourceKind: z.string(),
          createdAt: z.string(),
          createdByName: z.string(),
          otherName: z.string(),
          mine: z.boolean(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const contract = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1))[0];
      if (!contract || (contract.clientId !== args.userId && contract.professionalId !== args.userId)) {
        throw new Error("Contratación no encontrada.");
      }
      const rows = await db
        .select()
        .from(schema.conferences)
        .where(eq(schema.conferences.contractId, args.contractId))
        .orderBy(desc(schema.conferences.id));
      const out = [];
      for (const c of rows) {
        const creator = (await db.select().from(schema.users).where(eq(schema.users.id, c.createdById)).limit(1))[0];
        const other = (await db.select().from(schema.users).where(eq(schema.users.id, c.otherId)).limit(1))[0];
        out.push({
          ...conferenceView(c),
          createdByName: creator?.name ?? "",
          otherName: other?.name ?? "",
          mine: c.createdById === args.userId,
        });
      }
      return { conferences: out };
    },
  }),
} satisfies ActionsModule;
