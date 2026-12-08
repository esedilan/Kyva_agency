// KYVA AGENCY — server actions.
// One account, dual role (client + professional). KYVA PAY's provider is
// Stripe Connect: the owner's account is connected, but live charging stays
// in a clearly labeled test mode (status *_test, no real money moves) until
// the owner expressly activates real charges.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import * as schema from "./schema.js";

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
const ADMIN_SETUP_REQUIRED_MSG =
  "La cuenta de administrador aún no está activada. Actívala desde la ruta de administración (/admin) con tu código de activación de un solo uso y establece ahí tu contraseña.";

/** SHA-256 hex digest (WebCrypto) — used to check the activation code. */
async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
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

async function logSecurityEvent(db: Db, email: string, kind: "login_fail" | "login_ok" | "register" | "honeypot") {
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

async function notify(db: Db, userId: number, kind: string, text: string) {
  await db.insert(schema.notifications).values({ userId, kind, text });
}

type ConvRow = typeof schema.conversations.$inferSelect;

/**
 * Shared KYVA CONNECT send gate (text, image, offer and charge
 * messages all pass through it): the sender must be a participant of
 * an existing conversation, the account must be active, and sending
 * requires the matching active membership — or a paid contract on the
 * conversation. Also enforces the 20-messages-per-minute anti-spam
 * budget. Throws the same user-facing errors sendMessage always used.
 */
async function assertCanSendMessage(db: Db, conversationId: number, senderId: number): Promise<ConvRow> {
  const convs = await db.select().from(schema.conversations).where(eq(schema.conversations.id, conversationId)).limit(1);
  const conv = convs[0];
  if (!conv || (conv.clientId !== senderId && conv.professionalId !== senderId)) {
    throw new Error("Conversación no encontrada.");
  }
  await assertAccountActive(db, senderId);
  let allowed = false;
  if (conv.contractId) {
    const pays = await db
      .select()
      .from(schema.payments)
      .where(and(eq(schema.payments.contractId, conv.contractId), eq(schema.payments.status, "confirmed_test")));
    allowed = pays.length > 0;
  }
  if (!allowed) {
    const plan = conv.clientId === senderId ? "client" : "professional";
    allowed = (await activeSub(db, senderId, plan as "client" | "professional")) !== null;
  }
  if (!allowed) {
    throw new Error("La mensajería privada requiere tu membresía activa. Actívala en Planes por $50 MXN/mes.");
  }
  const mine = await db.select().from(schema.messages).where(eq(schema.messages.senderId, senderId));
  const recentCount = mine.filter((x) => x.createdAt.getTime() > Date.now() - 60_000).length;
  if (recentCount >= 20) {
    throw new Error("Estás enviando mensajes demasiado rápido. Espera un momento e inténtalo de nuevo.");
  }
  return conv;
}

async function activeSub(db: Db, userId: number, plan: "client" | "professional") {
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
  const rows = await db
    .select()
    .from(schema.reviews)
    .where(eq(schema.reviews.professionalId, professionalUserId));
  if (rows.length === 0) return { rating: null as number | null, reviewCount: 0 };
  const avg =
    rows.reduce(
      (a, r) => a + (r.quality + r.communication + r.professionalism + r.punctuality) / 4,
      0,
    ) / rows.length;
  return { rating: Math.round(avg * 10) / 10, reviewCount: rows.length };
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
  rating: z.number().nullable(),
  reviewCount: z.number(),
  serviceCount: z.number(),
});

type ProfileRow = typeof schema.profiles.$inferSelect;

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
    rating,
    reviewCount,
    serviceCount: svcs.length,
  };
}

// ---------- seed: taxonomy + starter catalog (seeded once) ----------

const CATEGORIES: Array<[string, string, string, string]> = [
  ["Legal", "legal", "Abogados y asesoría jurídica", "scale"],
  ["Salud y psicología", "salud-psicologia", "Psicólogos, médicos y terapeutas", "heart"],
  ["Diseño", "diseno", "Diseño gráfico, UX/UI y branding", "pen"],
  ["Tecnología", "tecnologia", "Desarrollo web, apps y soporte técnico", "code"],
  ["Hogar y construcción", "hogar-construccion", "Remodelaciones, arquitectura y oficios", "home"],
  ["Oficios técnicos", "oficios", "Electricistas, plomeros, mecánicos y técnicos", "wrench"],
  ["Finanzas y contabilidad", "finanzas", "Contadores, fiscalistas y asesores", "calculator"],
  ["Marketing", "marketing", "Agencias, publicidad y redes sociales", "megaphone"],
  ["Fotografía y video", "fotografia-video", "Fotógrafos y productores audiovisuales", "camera"],
  ["Educación", "educacion", "Profesores, tutores y cursos", "book"],
  ["Eventos", "eventos", "Organización y servicios para eventos", "party"],
  ["Limpieza", "limpieza", "Servicios de limpieza profesional", "sparkles"],
  ["Transporte", "transporte", "Mudanzas, fletes y transporte", "truck"],
  ["Consultoría", "consultoria", "Consultores de negocio y estrategia", "compass"],
  ["Belleza y bienestar", "belleza", "Estilismo, spa y cuidado personal", "flower"],
];

async function ensureSeed(db: Db) {
  // Idempotent PER SECTION, never all-or-nothing: each block checks its
  // own rows by their natural key (category slug / account email) and
  // only inserts what is missing. A first run that died halfway — a
  // cold serverless function timing out against the remote database,
  // a transient network error — therefore HEALS on the next call
  // instead of bricking the catalog forever behind an early return.
  const existingCats = await db.select().from(schema.categories).limit(1);
  if (existingCats.length === 0) {
    for (const [name, slug, blurb, icon] of CATEGORIES) {
      await db.insert(schema.categories).values({ name, slug, blurb, icon });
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
    // Keyed by email like the showcase profiles: an existing catalog
    // account (and whatever profile it owns today) is never duplicated
    // or overwritten by a re-run.
    const already = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, c.email))
      .limit(1);
    if (already.length > 0) continue;
    const uid = await mkUser(c.name, c.email, "professional", c.location);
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
// adminReviewVerification). Keyed by email: existing rows are never
// overwritten, so owner edits in production survive re-runs.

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
  let created = 0;
  for (const s of SHOWCASE_PROFILES) {
    const existing = await db.select().from(schema.users).where(eq(schema.users.email, s.email)).limit(1);
    if (existing.length > 0) continue;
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
    const [p] = await db
      .insert(schema.profiles)
      .values({
        userId: u!.id,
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
  professionalCount: z.number(),
  requestCount: z.number(),
});

const serviceShape = z.object({
  id: z.number(),
  profileId: z.number(),
  title: z.string(),
  description: z.string(),
  price: z.number(),
  deliveryTime: z.string(),
  active: z.boolean(),
});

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
  modality: z.string(),
  urgency: z.string(),
  desiredDate: z.string(),
  status: z.string(),
  proposalCount: z.number(),
  createdAt: z.string(),
});

type RequestRow = typeof schema.requests.$inferSelect;

async function toRequest(db: Db, r: RequestRow) {
  const client = await db.select().from(schema.users).where(eq(schema.users.id, r.clientId)).limit(1);
  const props = await db.select().from(schema.proposals).where(eq(schema.proposals.requestId, r.id));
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
    modality: r.modality,
    urgency: r.urgency,
    desiredDate: r.desiredDate,
    status: r.status,
    proposalCount: props.length,
    createdAt: r.createdAt.toISOString(),
  };
}

const proposalShape = z.object({
  id: z.number(),
  requestId: z.number(),
  professionalId: z.number(),
  professionalName: z.string(),
  serviceName: z.string(),
  description: z.string(),
  scope: z.string(),
  price: z.number(),
  deliveryTime: z.string(),
  deliverables: z.string(),
  terms: z.string(),
  status: z.string(),
  createdAt: z.string(),
});

type ProposalRow = typeof schema.proposals.$inferSelect;

async function toProposal(db: Db, p: ProposalRow) {
  const pro = await db.select().from(schema.users).where(eq(schema.users.id, p.professionalId)).limit(1);
  return {
    id: p.id,
    requestId: p.requestId,
    professionalId: p.professionalId,
    professionalName: pro[0]?.name ?? "",
    serviceName: p.serviceName,
    description: p.description,
    scope: p.scope,
    price: p.price,
    deliveryTime: p.deliveryTime,
    deliverables: p.deliverables,
    terms: p.terms,
    status: p.status,
    createdAt: p.createdAt.toISOString(),
  };
}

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

// ---------- actions ----------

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
      }),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      await ensureShowcaseProfiles(db);
      const cats = await db.select().from(schema.categories);
      const allProfiles = await db.select().from(schema.profiles);
      const openReqs = await db
        .select()
        .from(schema.requests)
        .where(eq(schema.requests.status, "open"))
        .orderBy(desc(schema.requests.id));
      const categories = await Promise.all(
        cats.map(async (c) => ({
          id: c.id,
          name: c.name,
          slug: c.slug,
          blurb: c.blurb,
          icon: c.icon,
          professionalCount: allProfiles.filter((p) => p.category === c.name).length,
          requestCount: openReqs.filter((r) => r.category === c.name).length,
        })),
      );
      const featuredProfiles = [...allProfiles]
        .sort((a, b) => Number(b.identityVerified) - Number(a.identityVerified))
        .slice(0, 6);
      const featured = await Promise.all(featuredProfiles.map((p) => toProfile(db, p, ctx)));
      const latestRequests = await Promise.all(openReqs.slice(0, 6).map((r) => toRequest(db, r)));
      const svcRows = await db
        .select()
        .from(schema.services)
        .where(eq(schema.services.active, true))
        .orderBy(desc(schema.services.id))
        .limit(6);
      const popularServices = await Promise.all(
        svcRows.map(async (s) => {
          const prof = allProfiles.find((p) => p.id === s.profileId);
          return {
            id: s.id,
            profileId: s.profileId,
            title: s.title,
            description: s.description,
            price: s.price,
            deliveryTime: s.deliveryTime,
            active: s.active,
            professionalName: prof?.businessName || prof?.headline || "",
            category: prof?.category ?? "",
            location: prof?.location ?? "",
          };
        }),
      );
      const completed = await db
        .select({ id: schema.contracts.id })
        .from(schema.contracts)
        .where(eq(schema.contracts.status, "completed"));
      return {
        categories,
        featured,
        latestRequests,
        popularServices,
        counts: {
          professionals: allProfiles.length,
          requests: openReqs.length,
          services: svcRows.length,
          categories: cats.length,
          verified: allProfiles.filter((p) => p.identityVerified).length,
          completedContracts: completed.length,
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
    }),
    response: z.object({ user: userShape }),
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
      assertPasswordStrength(args.password, email);
      const [u] = await db
        .insert(schema.users)
        .values({
          name: args.name,
          email,
          passwordHash: await hashPassword(args.password),
          accountType: args.accountType,
          phone: args.phone,
          location: args.location,
          // First-time default appearance: light mode. The user can
          // switch to dark or auto at any time; the choice then syncs.
          themePref: "light",
        })
        .returning();
      ctx.invalidateQueries();
      return { user: toUser(u!) };
    },
  }),

  login: defineAction({
    description: "Signs in with email and password and returns the session user.",
    request: z.object({
      email: z.string().trim().email().max(120),
      password: z.string().min(1).max(72),
    }),
    response: z.object({ user: userShape }),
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
      const rows = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, email))
        .limit(1);
      const u = rows[0];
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
      if (u.status === "suspended") throw new Error("Esta cuenta está suspendida. Contacta a soporte KYVA.");
      await logSecurityEvent(db, email, "login_ok");
      // Transparent upgrade: v2 and legacy hashes are re-stored as v3
      // (PBKDF2-HMAC-SHA-256) on the next successful sign-in.
      if (matched === "legacy" || matched === "v2") {
        await db.update(schema.users).set({ passwordHash: await hashPassword(args.password) }).where(eq(schema.users.id, u.id));
      }
      return { user: toUser(u) };
    },
  }),

  adminAuthStatus: defineAction({
    description: "Reports the administrator door state for the /admin route: the owner's unique username and whether the account still awaits its one-time activation.",
    request: z.object({}),
    response: z.object({ username: z.string(), activationRequired: z.boolean() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      const rows = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin")).limit(1);
      return { username: ADMIN_USERNAME, activationRequired: !!rows[0]?.mustChangePassword };
    },
  }),

  adminActivate: defineAction({
    description: "One-time activation of the KYVA ADMIN account from the /admin route: the owner presents his private activation code (only its SHA-256 hash is stored; the code is consumed on use) and sets his own strong password. Works only while the account has no password yet; afterwards it can never be used again.",
    request: z.object({
      code: z.string().trim().min(8).max(80),
      newPassword: z.string().min(12).max(72),
    }),
    response: z.object({ user: userShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      // Tight attempt budget, recorded in the anti-abuse feed: five
      // tries per hour across the whole platform, then it locks.
      await enforceRateLimit(db, "platform:admin_activation", "admin_activation", 5, 60);
      const rows = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin")).limit(1);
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
      return { user: toUser(updated!) };
    },
  }),

  adminLogin: defineAction({
    description: "Administrator sign-in for the /admin route: only the owner's unique username (dilan.admin) on the admin account, with the same brute-force lockout as the public login. The public email login refuses admin accounts, so this is the only door.",
    request: z.object({
      username: z.string().trim().max(60),
      password: z.string().min(1).max(72),
    }),
    response: z.object({ user: userShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await ensureSeed(db);
      const username = args.username.toLowerCase();
      const rows = await db.select().from(schema.users).where(eq(schema.users.username, username)).limit(1);
      const u = rows[0];
      // Uniform refusal for any other username (same PBKDF2 burn as a
      // real verification): nothing reveals whether it exists.
      if (!u || u.accountType !== "admin" || username !== ADMIN_USERNAME) {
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
      return { user: toUser(u) };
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
      await notify(db, u.id, "security", "La contraseña de tu cuenta KYVA se cambió correctamente.");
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
      await notify(db, args.userId, "verification", args.kind === "email" ? "Tu correo quedó verificado." : "Tu teléfono quedó verificado.");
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
      if (ownerRows[0]?.accountType === "company" && !args.businessName.trim()) {
        throw new Error("Las cuentas de empresa deben indicar el nombre de la empresa: es el nombre que verán los clientes en el marketplace.");
      }
      const values = {
        businessName: args.businessName,
        headline: args.headline,
        category: args.category,
        specialties: args.specialties,
        bio: args.bio,
        location: args.location,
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
      const key = `avatars/user-${args.userId}-${Date.now()}`;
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
      const key = `banners/profile-${prof.id}-${Date.now()}`;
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
    response: z.object({ user: userShape }),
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
        // Google sign-in never bypasses the admin forced-setup lock or
        // a suspension — the same doors as password sign-in.
        if (u.mustChangePassword) throw new Error(ADMIN_SETUP_REQUIRED_MSG);
        if (u.status === "suspended") throw new Error("Esta cuenta está suspendida. Contacta a soporte KYVA.");
        if (!u.emailVerified) {
          await db.update(schema.users).set({ emailVerified: true }).where(eq(schema.users.id, u.id));
          u = { ...u, emailVerified: true };
        }
      } else {
        // First Google sign-in creates the account. Its password is a
        // random secret nobody knows (hashed like any other), so the
        // account is reachable through Google or a future password set
        // by its owner — never through a guessable default.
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
      return { user: toUser(u) };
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
      await notify(db, args.adminId, "security", "El inicio de sesión con Google quedó configurado y activo en KYVA.");
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  searchProfessionals: defineAction({
    description: "Searches the marketplace: filters professionals by text, category, location, modality, price and availability.",
    request: z.object({
      query: z.string().trim().max(120).default(""),
      category: z.string().trim().max(60).default(""),
      location: z.string().trim().max(120).default(""),
      modality: z.enum(["", "presencial", "remoto", "ambos"]).default(""),
      maxPrice: z.number().int().min(0).max(10000000).default(0),
      availableOnly: z.boolean().default(false),
      verifiedOnly: z.boolean().default(false),
      sort: z.enum(["relevance", "price_asc", "price_desc", "rating", "experience"]).default("relevance"),
    }),
    response: z.object({ professionals: z.array(profileShape) }),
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
      const q = args.query.trim();
      const loc = normalizeText(args.location);
      const filtered = rows.filter((p) => {
        if (args.category && p.category !== args.category) return false;
        if (args.modality && p.modality !== args.modality && p.modality !== "ambos") return false;
        if (args.maxPrice > 0 && p.priceFrom > args.maxPrice) return false;
        if (args.availableOnly && p.availabilityStatus !== "disponible") return false;
        if (args.verifiedOnly && !p.identityVerified) return false;
        if (loc && !normalizeText(p.location).includes(loc)) return false;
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
      return { professionals: profiles };
    },
  }),

  getProfessional: defineAction({
    description: "Returns one professional's full public profile: services, reviews and verification badges.",
    request: z.object({
      profileId: z.number().int().positive(),
      viewerId: z.number().int().min(0).default(0),
    }),
    response: z.object({
      profile: profileShape,
      services: z.array(serviceShape),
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
          createdAt: z.string(),
        }),
      ),
      isFavorite: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.profiles).where(eq(schema.profiles.id, args.profileId)).limit(1);
      const p = rows[0];
      if (!p) throw new Error("Este perfil ya no está disponible.");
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
      const revRows = await db
        .select()
        .from(schema.reviews)
        .where(eq(schema.reviews.professionalId, p.userId))
        .orderBy(desc(schema.reviews.id));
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
            createdAt: r.createdAt.toISOString(),
          };
        }),
      );
      let isFavorite = false;
      if (args.viewerId > 0) {
        const fav = await db
          .select()
          .from(schema.favorites)
          .where(and(eq(schema.favorites.userId, args.viewerId), eq(schema.favorites.profileId, p.id)))
          .limit(1);
        isFavorite = fav.length > 0;
      }
      return {
        profile,
        services: svcs.map((s) => ({
          id: s.id, profileId: s.profileId, title: s.title, description: s.description,
          price: s.price, deliveryTime: s.deliveryTime, active: s.active,
        })),
        reviews,
        isFavorite,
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
      await db.insert(schema.favorites).values({ userId: args.userId, profileId: args.profileId });
      ctx.invalidateQueries();
      return { isFavorite: true };
    },
  }),

  listFavorites: defineAction({
    description: "Lists the user's saved favorite professionals.",
    request: z.object({ userId: z.number().int().positive() }),
    response: z.object({ professionals: z.array(profileShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const favs = await db.select().from(schema.favorites).where(eq(schema.favorites.userId, args.userId)).orderBy(desc(schema.favorites.id));
      const out = [];
      for (const f of favs) {
        const rows = await db.select().from(schema.profiles).where(eq(schema.profiles.id, f.profileId)).limit(1);
        if (rows[0]) out.push(await toProfile(db, rows[0], ctx));
      }
      return { professionals: out };
    },
  }),

  createService: defineAction({
    description: "Publishes a new service on the professional's profile.",
    request: z.object({
      userId: z.number().int().positive(),
      title: z.string().trim().min(5).max(140),
      description: z.string().trim().max(800),
      price: z.number().int().min(0).max(10000000),
      deliveryTime: z.string().trim().max(80),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const prof = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, args.userId)).limit(1);
      if (!prof[0]) throw new Error("Primero crea tu perfil profesional.");
      await assertAccountActive(db, args.userId);
      const [s] = await db
        .insert(schema.services)
        .values({ profileId: prof[0].id, title: args.title, description: args.description, price: args.price, deliveryTime: args.deliveryTime })
        .returning({ id: schema.services.id });
      ctx.invalidateQueries();
      return { id: s!.id };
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
      await assertAccountActive(db, args.userId);
      await db.update(schema.services).set({ active: args.active }).where(eq(schema.services.id, args.serviceId));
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
      const rows = await db.select().from(schema.services).where(eq(schema.services.profileId, prof[0].id)).orderBy(desc(schema.services.id));
      return {
        services: rows.map((s) => ({
          id: s.id, profileId: s.profileId, title: s.title, description: s.description,
          price: s.price, deliveryTime: s.deliveryTime, active: s.active,
        })),
      };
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
      modality: z.enum(["presencial", "remoto", "ambos"]).default("ambos"),
      urgency: z.enum(["baja", "media", "alta"]).default("media"),
      desiredDate: z.string().trim().max(20).default(""),
    }),
    response: z.object({ id: z.number(), matchedProfessionals: z.number() }),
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
          modality: args.modality,
          urgency: args.urgency,
          desiredDate: args.desiredDate,
        })
        .returning({ id: schema.requests.id });
      // Smart matching: notify professionals in the same category.
      const matches = await db.select().from(schema.profiles).where(eq(schema.profiles.category, args.category));
      for (const m of matches) {
        if (m.userId !== args.clientId) {
          await notify(db, m.userId, "request_match", `Nueva solicitud en ${args.category}: “${args.title}”.`);
        }
      }
      ctx.invalidateQueries();
      return { id: r!.id, matchedProfessionals: matches.length };
    },
  }),

  listRequests: defineAction({
    description: "Lists open marketplace requests, optionally filtered by category, text or modality (opportunities for professionals).",
    request: z.object({
      category: z.string().trim().max(60).default(""),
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
      const q = args.query.trim();
      const filtered = rows.filter((r) => {
        if (args.category && r.category !== args.category) return false;
        if (args.modality && r.modality !== args.modality && r.modality !== "ambos") return false;
        if (q && !textMatches(`${r.title} ${r.description} ${r.specialty} ${r.location}`, q)) return false;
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
        .where(eq(schema.requests.clientId, args.userId))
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
      await assertAccountActive(db, args.userId);
      await db.update(schema.requests).set({ status: args.status }).where(eq(schema.requests.id, args.requestId));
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
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.requests).where(eq(schema.requests.id, args.requestId)).limit(1);
      if (!rows[0]) throw new Error("Esta solicitud ya no está disponible.");
      const request = await toRequest(db, rows[0]);
      const propRows = await db
        .select()
        .from(schema.proposals)
        .where(eq(schema.proposals.requestId, args.requestId))
        .orderBy(desc(schema.proposals.id));
      const all = await Promise.all(propRows.map((p) => toProposal(db, p)));
      const isOwner = args.viewerId === request.clientId;
      const mine = all.find((p) => p.professionalId === args.viewerId) ?? null;
      return {
        request,
        proposals: isOwner ? all : [],
        myProposal: mine,
      };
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
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.professionalId);
      await enforceRateLimit(db, `user:${args.professionalId}`, "send_proposal", 20, 60);
      const sub = await activeSub(db, args.professionalId, "professional");
      if (!sub) throw new Error("Necesitas KYVA PROFESSIONAL activo para enviar propuestas.");
      const reqRows = await db.select().from(schema.requests).where(eq(schema.requests.id, args.requestId)).limit(1);
      const req = reqRows[0];
      if (!req || req.status !== "open") throw new Error("Esta solicitud ya no acepta propuestas.");
      if (req.clientId === args.professionalId) throw new Error("No puedes enviar una propuesta a tu propia solicitud.");
      const dup = await db
        .select()
        .from(schema.proposals)
        .where(and(eq(schema.proposals.requestId, args.requestId), eq(schema.proposals.professionalId, args.professionalId)))
        .limit(1);
      if (dup.length > 0) throw new Error("Ya enviaste una propuesta a esta solicitud.");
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
        })
        .returning({ id: schema.proposals.id });
      await notify(db, req.clientId, "proposal", `Recibiste una propuesta de $${args.price.toLocaleString("es-MX")} MXN para “${req.title}”.`);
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
        const base = await toProposal(db, p);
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
      if (args.action === "reject") {
        await db.update(schema.proposals).set({ status: "rejected" }).where(eq(schema.proposals.id, prop.id));
        await notify(db, prop.professionalId, "proposal", `Tu propuesta para “${req.title}” fue rechazada.`);
        ctx.invalidateQueries();
        return { contractId: null, conversationId: null };
      }
      if (args.action === "changes") {
        await db.update(schema.proposals).set({ status: "changes_requested" }).where(eq(schema.proposals.id, prop.id));
        await notify(db, prop.professionalId, "proposal", `El cliente pidió cambios en tu propuesta para “${req.title}”. Escríbele por KYVA CONNECT.`);
        ctx.invalidateQueries();
        return { contractId: null, conversationId: null };
      }
      await db.update(schema.proposals).set({ status: "accepted" }).where(eq(schema.proposals.id, prop.id));
      await db.update(schema.requests).set({ status: "in_progress" }).where(eq(schema.requests.id, req.id));
      const [contract] = await db
        .insert(schema.contracts)
        .values({
          proposalId: prop.id,
          clientId: req.clientId,
          professionalId: prop.professionalId,
          title: prop.serviceName,
          scope: prop.scope,
          amount: prop.price,
          status: "pending_payment",
        })
        .returning({ id: schema.contracts.id });
      const [conv] = await db
        .insert(schema.conversations)
        .values({ clientId: req.clientId, professionalId: prop.professionalId, requestId: req.id, contractId: contract!.id })
        .returning({ id: schema.conversations.id });
      await notify(db, prop.professionalId, "contract", `Tu propuesta fue aceptada: se creó la contratación “${prop.serviceName}” por $${prop.price.toLocaleString("es-MX")} MXN.`);
      ctx.invalidateQueries();
      return { contractId: contract!.id, conversationId: conv!.id };
    },
  }),

  hireService: defineAction({
    description: "Hires a published service directly: creates a pending-payment contract and a conversation with the professional.",
    request: z.object({
      clientId: z.number().int().positive(),
      serviceId: z.number().int().positive(),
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
      const [contract] = await db
        .insert(schema.contracts)
        .values({
          clientId: args.clientId,
          professionalId: prof[0].userId,
          title: svc[0].title,
          scope: svc[0].description,
          amount: svc[0].price,
          status: "pending_payment",
        })
        .returning({ id: schema.contracts.id });
      const [conv] = await db
        .insert(schema.conversations)
        .values({ clientId: args.clientId, professionalId: prof[0].userId, contractId: contract!.id })
        .returning({ id: schema.conversations.id });
      await notify(db, prof[0].userId, "contract", `Nueva contratación directa: “${svc[0].title}” por $${svc[0].price.toLocaleString("es-MX")} MXN.`);
      ctx.invalidateQueries();
      return { contractId: contract!.id, conversationId: conv!.id };
    },
  }),

  // ---------- KYVA CONNECT (chat) ----------

  startConversation: defineAction({
    description: "Opens (or reuses) a KYVA CONNECT conversation between a client and a professional.",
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
      await enforceRateLimit(db, `user:${args.clientId}`, "start_conversation", 30, 60);
      const existing = await db
        .select()
        .from(schema.conversations)
        .where(and(eq(schema.conversations.clientId, args.clientId), eq(schema.conversations.professionalId, args.professionalId)))
        .orderBy(desc(schema.conversations.id));
      const match = existing.find((c) => (args.requestId > 0 ? c.requestId === args.requestId : c.requestId === null)) ?? existing[0];
      if (match) return { conversationId: match.id };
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
          lastAt: z.string(),
          unread: z.number(),
          contractId: z.number().nullable(),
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
      const out = [];
      for (const c of convs) {
        const otherId = c.clientId === args.userId ? c.professionalId : c.clientId;
        const other = await db.select().from(schema.users).where(eq(schema.users.id, otherId)).limit(1);
        const prof = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, otherId)).limit(1);
        const msgs = await db
          .select()
          .from(schema.messages)
          .where(eq(schema.messages.conversationId, c.id))
          .orderBy(desc(schema.messages.id));
        const last = msgs[0];
        out.push({
          id: c.id,
          otherId,
          otherName: other[0]?.name ?? "",
          otherAvatarUrl: other[0] ? await blobUrl(ctx, other[0].avatarBlobKey) : "",
          otherHeadline: prof[0]?.headline ?? "",
          lastMessage: last && !last.body.startsWith("e2ee1:") ? last.body : "",
          lastEncrypted: !!last && last.body.startsWith("e2ee1:"),
          lastKind: last?.kind ?? "text",
          lastAt: (last?.createdAt ?? c.createdAt).toISOString(),
          unread: msgs.filter((m) => m.senderId !== args.userId && m.readAt === null).length,
          contractId: c.contractId ?? null,
        });
      }
      out.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
      return { conversations: out };
    },
  }),

  getMessages: defineAction({
    description: "Returns a conversation's messages and marks the other party's messages as read. Also reports whether the viewer may send (membership or paid contract).",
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
          edited: z.boolean(),
          serviceId: z.number(),
          serviceTitle: z.string(),
          servicePrice: z.number(),
          contractId: z.number(),
          chargeAmount: z.number(),
          chargeStatus: z.string(),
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
      contractId: z.number().nullable(),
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
      const msgs = await db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.conversationId, conv.id))
        .orderBy(schema.messages.id);
      for (const m of msgs) {
        if (m.senderId !== args.userId && m.readAt === null) {
          await db.update(schema.messages).set({ readAt: new Date() }).where(eq(schema.messages.id, m.id));
        }
      }
      // Membership gate: private messaging needs the matching active plan,
      // unless the conversation belongs to a paid contract (follow-up access).
      let canSend = false;
      let needsPlan = "";
      if (conv.contractId) {
        const pays = await db
          .select()
          .from(schema.payments)
          .where(and(eq(schema.payments.contractId, conv.contractId), eq(schema.payments.status, "confirmed_test")));
        canSend = pays.length > 0;
      }
      if (!canSend) {
        const isClientSide = conv.clientId === args.userId;
        const plan = isClientSide ? "client" : "professional";
        const sub = await activeSub(db, args.userId, plan as "client" | "professional");
        canSend = sub !== null;
        needsPlan = isClientSide ? "KYVA CLIENT" : "KYVA PROFESSIONAL";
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
          edited: m.editedAt !== null,
          serviceId: typeof payload.serviceId === "number" ? payload.serviceId : 0,
          serviceTitle: typeof payload.title === "string" ? payload.title : "",
          servicePrice: typeof payload.price === "number" ? payload.price : 0,
          contractId: payloadContractId,
          chargeAmount: typeof payload.amount === "number" ? payload.amount : 0,
          chargeStatus,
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
        contractId: conv.contractId ?? null,
        myRole: conv.clientId === args.userId ? ("client" as const) : ("professional" as const),
      };
    },
  }),

  sendMessage: defineAction({
    description: "Sends a KYVA CONNECT message. Requires the matching active membership or a paid contract on the conversation. The body arrives already encrypted end-to-end by the sender's device (AES-GCM ciphertext, prefix e2ee1:) and is stored verbatim — the server cannot read it.",
    request: z.object({
      conversationId: z.number().int().positive(),
      senderId: z.number().int().positive(),
      body: z.string().trim().min(1).max(2000),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const convs = await db.select().from(schema.conversations).where(eq(schema.conversations.id, args.conversationId)).limit(1);
      const conv = convs[0];
      if (!conv || (conv.clientId !== args.senderId && conv.professionalId !== args.senderId)) {
        throw new Error("Conversación no encontrada.");
      }
      await assertAccountActive(db, args.senderId);
      let allowed = false;
      if (conv.contractId) {
        const pays = await db
          .select()
          .from(schema.payments)
          .where(and(eq(schema.payments.contractId, conv.contractId), eq(schema.payments.status, "confirmed_test")));
        allowed = pays.length > 0;
      }
      if (!allowed) {
        const plan = conv.clientId === args.senderId ? "client" : "professional";
        allowed = (await activeSub(db, args.senderId, plan as "client" | "professional")) !== null;
      }
      if (!allowed) {
        throw new Error("La mensajería privada requiere tu membresía activa. Actívala en Planes por $50 MXN/mes.");
      }
      // Anti-spam / anti-bot: at most 20 messages per minute per sender.
      const lastMinute = await db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.senderId, args.senderId));
      const recentCount = lastMinute.filter((x) => x.createdAt.getTime() > Date.now() - 60_000).length;
      if (recentCount >= 20) {
        throw new Error("Estás enviando mensajes demasiado rápido. Espera un momento e inténtalo de nuevo.");
      }
      const [m] = await db
        .insert(schema.messages)
        .values({ conversationId: conv.id, senderId: args.senderId, body: args.body })
        .returning({ id: schema.messages.id });
      const otherId = conv.clientId === args.senderId ? conv.professionalId : conv.clientId;
      await notify(db, otherId, "message", "Tienes un mensaje nuevo en KYVA CONNECT.");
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
      if (m.kind === "image") throw new Error("Las fotos no se pueden editar; envía una nueva si quieres cambiarla.");
      await assertAccountActive(db, args.userId);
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
      const key = `chat/conversation-${conv.id}-${Date.now()}`;
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      const [m] = await db
        .insert(schema.messages)
        .values({ conversationId: conv.id, senderId: args.senderId, body: args.body, kind: "image", imageBlobKey: key })
        .returning({ id: schema.messages.id });
      const otherId = conv.clientId === args.senderId ? conv.professionalId : conv.clientId;
      await notify(db, otherId, "message", "Te enviaron una foto en KYVA CONNECT.");
      ctx.invalidateQueries();
      return { id: m!.id, imageUrl: await blobUrl(ctx, key) };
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
      const otherId = conv.clientId === args.senderId ? conv.professionalId : conv.clientId;
      await notify(db, otherId, "message", `Te ofrecieron un servicio en KYVA CONNECT: “${svc[0].title}”.`);
      ctx.invalidateQueries();
      return { id: m!.id };
    },
  }),

  sendChatCharge: defineAction({
    description: "The conversation's professional charges the client from inside the chat: creates a real pending-payment contract and a charge card message pointing at it. The client pays it through the normal KYVA PAY checkout (95/5 split applies); the card reads the contract's live status.",
    request: z.object({
      conversationId: z.number().int().positive(),
      senderId: z.number().int().positive(),
      title: z.string().trim().min(3).max(120),
      amount: z.number().int().min(1).max(10000000),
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
      const [contract] = await db
        .insert(schema.contracts)
        .values({
          clientId: conv.clientId,
          professionalId: conv.professionalId,
          title: args.title,
          scope: "Cobro enviado desde KYVA CONNECT.",
          amount: args.amount,
          status: "pending_payment",
        })
        .returning({ id: schema.contracts.id });
      const payload = JSON.stringify({ contractId: contract!.id, title: args.title, amount: args.amount });
      const [m] = await db
        .insert(schema.messages)
        .values({ conversationId: conv.id, senderId: args.senderId, body: args.body, kind: "charge", payload })
        .returning({ id: schema.messages.id });
      await notify(db, conv.clientId, "contract", `Tienes un cobro en KYVA CONNECT: “${args.title}” por $${args.amount.toLocaleString("es-MX")} MXN.`);
      ctx.invalidateQueries();
      return { id: m!.id, contractId: contract!.id };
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
          amount: z.number(),
          status: z.string(),
          clientId: z.number(),
          clientName: z.string(),
          professionalId: z.number(),
          professionalName: z.string(),
          role: z.string(),
          hasReview: z.boolean(),
          createdAt: z.string(),
          updatedAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.contracts)
        .where(or(eq(schema.contracts.clientId, args.userId), eq(schema.contracts.professionalId, args.userId)))
        .orderBy(desc(schema.contracts.id));
      const out = [];
      for (const c of rows) {
        const client = await db.select().from(schema.users).where(eq(schema.users.id, c.clientId)).limit(1);
        const pro = await db.select().from(schema.users).where(eq(schema.users.id, c.professionalId)).limit(1);
        const rev = await db.select().from(schema.reviews).where(eq(schema.reviews.contractId, c.id)).limit(1);
        out.push({
          id: c.id,
          title: c.title,
          scope: c.scope,
          amount: c.amount,
          status: c.status,
          clientId: c.clientId,
          clientName: client[0]?.name ?? "",
          professionalId: c.professionalId,
          professionalName: pro[0]?.name ?? "",
          role: c.clientId === args.userId ? "client" : "professional",
          hasReview: rev.length > 0,
          createdAt: c.createdAt.toISOString(),
          updatedAt: c.updatedAt.toISOString(),
        });
      }
      return { contracts: out };
    },
  }),

  payContract: defineAction({
    description: "KYVA PAY test-mode checkout: records the service payment, confirms the contract and — in the same flow — creates the professional's guaranteed settlement (payouts ledger) for exactly the 95% net with its own folio, then notifies both parties. No real money moves in the test environment; in live mode the same settlement is the Stripe Connect destination transfer.",
    request: z.object({
      contractId: z.number().int().positive(),
      userId: z.number().int().positive(),
      method: z.enum(["card", "spei"]),
    }),
    response: z.object({ paymentId: z.number(), reference: z.string(), commission: z.number(), proNet: z.number(), payoutId: z.number(), payoutReference: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "pay_contract", 10, 60);
      const rows = await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1);
      const c = rows[0];
      if (!c || c.clientId !== args.userId) throw new Error("Contratación no encontrada.");
      if (c.status !== "pending_payment") throw new Error("Esta contratación ya no está pendiente de pago.");
      const existing = await db
        .select()
        .from(schema.payments)
        .where(and(eq(schema.payments.contractId, c.id), eq(schema.payments.status, "confirmed_test")));
      if (existing.length > 0) throw new Error("Este pago ya fue registrado (protección contra pagos duplicados).");
      // Stripe Connect split model: 5% platform commission to KYVA,
      // 95% net to the professional. Recorded on the payment row so the
      // ledger, the wallet and KYVA ADMIN all read the same numbers.
      const { commission, proNet } = splitServicePayment(c.amount);
      const reference = ref("KYVA-PAY");
      const [pay] = await db
        .insert(schema.payments)
        .values({
          userId: args.userId,
          counterpartyId: c.professionalId,
          kind: "service",
          contractId: c.id,
          amount: c.amount,
          method: args.method,
          status: "confirmed_test",
          reference,
          commissionMxn: commission,
          proNetMxn: proNet,
        })
        .returning({ id: schema.payments.id });
      // THE GUARANTEE: the professional's settlement is born in the same
      // flow as the payment — there is no state in which a contract is
      // paid but the professional's 95% is not registered in their name
      // with its own folio. KYVA keeps only the 5% commission; the net
      // is owed to the professional from this second and KYVA WALLET /
      // KYVA ADMIN read it from this ledger row.
      const payoutReference = ref("KYVA-LIQ");
      const [payout] = await db
        .insert(schema.payouts)
        .values({
          paymentId: pay!.id,
          professionalId: c.professionalId,
          contractId: c.id,
          grossMxn: c.amount,
          commissionMxn: commission,
          netMxn: proNet,
          status: "guaranteed",
          reference: payoutReference,
        })
        .returning({ id: schema.payouts.id });
      await db
        .update(schema.contracts)
        .set({ status: "paid", updatedAt: new Date() })
        .where(eq(schema.contracts.id, c.id));
      await notify(db, c.professionalId, "payment", `Pago confirmado (entorno de pruebas): $${c.amount.toLocaleString("es-MX")} MXN por “${c.title}”. Tu liquidación neta de $${proNet.toLocaleString("es-MX")} MXN (95%) quedó GARANTIZADA y registrada a tu nombre con el folio ${payoutReference}; la comisión KYVA del 5% es $${commission.toLocaleString("es-MX")} MXN. Puedes verla en KYVA WALLET.`);
      await notify(db, args.userId, "payment", `Pago registrado (entorno de pruebas): $${c.amount.toLocaleString("es-MX")} MXN por “${c.title}”. Comprobante ${reference}. La liquidación del profesional (95%, $${proNet.toLocaleString("es-MX")} MXN) quedó garantizada con el folio ${payoutReference}; KYVA retiene solo su comisión del 5% ($${commission.toLocaleString("es-MX")} MXN).`);
      ctx.invalidateQueries();
      return { paymentId: pay!.id, reference, commission, proNet, payoutId: payout!.id, payoutReference };
    },
  }),

  updateContractStatus: defineAction({
    description: "Moves a contract through its lifecycle: start work, mark delivered, complete, cancel, request refund or open a dispute.",
    request: z.object({
      contractId: z.number().int().positive(),
      userId: z.number().int().positive(),
      action: z.enum(["start", "deliver", "complete", "cancel", "refund", "dispute"]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1);
      const c = rows[0];
      if (!c || (c.clientId !== args.userId && c.professionalId !== args.userId)) throw new Error("Contratación no encontrada.");
      await assertAccountActive(db, args.userId);
      const isClient = c.clientId === args.userId;
      const transitions: Record<string, { from: string[]; to: typeof c.status; byClient: boolean | null; note: string }> = {
        start: { from: ["paid"], to: "in_progress", byClient: false, note: "El profesional inició el servicio." },
        deliver: { from: ["in_progress", "paid"], to: "delivered", byClient: false, note: "El profesional marcó el servicio como entregado." },
        complete: { from: ["delivered"], to: "completed", byClient: true, note: "El cliente confirmó la recepción: contratación completada." },
        cancel: { from: ["pending_payment", "paid"], to: "cancelled", byClient: null, note: "La contratación fue cancelada." },
        refund: { from: ["paid", "in_progress", "delivered"], to: "refund_requested", byClient: true, note: "El cliente solicitó un reembolso." },
        dispute: { from: ["paid", "in_progress", "delivered", "completed"], to: "disputed", byClient: null, note: "Se abrió una disputa. El equipo KYVA revisará el caso." },
      };
      const t = transitions[args.action]!;
      if (!t.from.includes(c.status)) throw new Error(`No se puede realizar esta acción con el estado actual (${c.status}).`);
      if (t.byClient === true && !isClient) throw new Error("Solo el cliente puede realizar esta acción.");
      if (t.byClient === false && isClient) throw new Error("Solo el profesional puede realizar esta acción.");
      // A refund request remembers the exact status it came from, so
      // KYVA ADMIN can restore it verbatim if the refund is rejected.
      await db
        .update(schema.contracts)
        .set({
          status: t.to,
          updatedAt: new Date(),
          ...(args.action === "refund" ? { refundFromStatus: c.status } : {}),
        })
        .where(eq(schema.contracts.id, c.id));
      const otherId = isClient ? c.professionalId : c.clientId;
      await notify(db, otherId, "contract", `${t.note} (“${c.title}”)`);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  // ---------- subscriptions ----------

  subscribe: defineAction({
    description: "Activates KYVA CLIENT or KYVA PROFESSIONAL ($50 MXN/month) through the KYVA PAY test checkout.",
    request: z.object({
      userId: z.number().int().positive(),
      plan: z.enum(["client", "professional"]),
      method: z.enum(["card", "spei"]),
    }),
    response: z.object({ subscription: subscriptionShape, reference: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      const current = await activeSub(db, args.userId, args.plan);
      if (current) throw new Error("Ya tienes esta membresía activa.");
      const reference = ref("KYVA-SUB");
      // Subscriptions go 100% to KYVA (no professional split): the full
      // amount is recorded as platform revenue on the payment row.
      await db.insert(schema.payments).values({
        userId: args.userId,
        kind: "subscription",
        plan: args.plan,
        amount: 50,
        method: args.method,
        status: "confirmed_test",
        reference,
        commissionMxn: 50,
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
          .values({ userId: args.userId, plan: args.plan, status: "active", priceMxn: 50, startedAt: now, currentPeriodEnd: end })
          .returning();
        sub = s!;
      }
      await notify(db, args.userId, "subscription", `Tu membresía ${args.plan === "client" ? "KYVA CLIENT" : "KYVA PROFESSIONAL"} está activa hasta el ${end.toLocaleDateString("es-MX")}.`);
      ctx.invalidateQueries();
      return { subscription: toSub(sub), reference };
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
      await notify(db, args.userId, "subscription", "Cancelaste tu membresía. Seguirá activa hasta el fin del periodo pagado y no se harán más cargos.");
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
      const target = args.targetRole;
      const source: "client" | "professional" = target === "client" ? "professional" : "client";
      // Path 1: the target role's membership is already paid — clean
      // switch, both roles stay alive, nothing is erased.
      const targetSub = await activeSub(db, args.userId, target);
      if (targetSub) {
        await db.update(schema.users).set({ accountType: target }).where(eq(schema.users.id, args.userId));
        await notify(db, args.userId, "account", `Ahora estás usando KYVA como ${target === "client" ? "cliente" : "profesional"}. Conservas las membresías de ambos roles y puedes cambiar cuando quieras.`);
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
      await notify(
        db,
        args.userId,
        "account",
        source === "professional"
          ? "Cambiaste al rol de cliente: tu perfil de proveedor y sus servicios se eliminaron de forma permanente y tu membresía KYVA PROFESSIONAL se canceló."
          : "Cambiaste al rol de profesional: tus solicitudes abiertas como cliente se eliminaron de forma permanente y tu membresía KYVA CLIENT se canceló.",
      );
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
    }),
    response: z.object({ depositId: z.number(), reference: z.string(), grossMxn: z.number(), feeMxn: z.number(), netMxn: z.number(), balance: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "wallet_deposit", 10, 60);
      const feeMxn = Math.round(args.amount * WALLET_DEPOSIT_FEE_RATE);
      const netMxn = args.amount - feeMxn;
      const reference = ref("KYVA-WALLET");
      const [d] = await db
        .insert(schema.walletDeposits)
        .values({ userId: args.userId, grossMxn: args.amount, feeMxn, netMxn, method: args.method, reference })
        .returning({ id: schema.walletDeposits.id });
      const me = await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1);
      const balance = (me[0]?.walletBalanceMxn ?? 0) + netMxn;
      await db.update(schema.users).set({ walletBalanceMxn: balance }).where(eq(schema.users.id, args.userId));
      await notify(db, args.userId, "payment", `Depósito a tu KYVA WALLET (entorno de pruebas): ${args.amount.toLocaleString("es-MX")} MXN, cargo por depósito 2%: ${feeMxn.toLocaleString("es-MX")} MXN, acreditado: ${netMxn.toLocaleString("es-MX")} MXN. Comprobante ${reference}.`);
      ctx.invalidateQueries();
      return { depositId: d!.id, reference, grossMxn: args.amount, feeMxn, netMxn, balance };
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
        await notify(db, a.id, "payment", `Solicitud de conexión de cobros (Stripe Connect): el usuario #${args.userId} pidió vincular su cuenta de liquidación.`);
      }
      await notify(db, args.userId, "payment", "Recibimos tu solicitud para conectar tus cobros con Stripe Connect. La cuenta de la plataforma ya está conectada; cuando se active el cobro real completarás tu registro seguro directamente en Stripe (KYVA nunca te pedirá tu tarjeta o cuenta bancaria por chat). Por ahora KYVA PAY sigue en modo de pruebas y no se mueve dinero real.");
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  // ---------- reviews ----------

  createReview: defineAction({
    description: "Client reviews a completed contract: quality, communication, professionalism and punctuality (1–5).",
    request: z.object({
      contractId: z.number().int().positive(),
      clientId: z.number().int().positive(),
      quality: z.number().int().min(1).max(5),
      communication: z.number().int().min(1).max(5),
      professionalism: z.number().int().min(1).max(5),
      punctuality: z.number().int().min(1).max(5),
      comment: z.string().trim().max(1000).default(""),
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
        })
        .returning({ id: schema.reviews.id });
      await notify(db, c.professionalId, "review", `Recibiste una reseña por “${c.title}”.`);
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
      await assertAccountActive(db, args.userId);
      await db.update(schema.reviews).set({ response: args.response }).where(eq(schema.reviews.id, args.reviewId));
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
          id: n.id, kind: n.kind, text: n.text, read: n.read, createdAt: n.createdAt.toISOString(),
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
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "submit_verification", 6, 1440);
      let cedulaBlobKey = "";
      if (args.cedulaImage) {
        const bytes = decodeImageUpload(args.cedulaImage.dataBase64, args.cedulaImage.mimeType);
        cedulaBlobKey = `cedulas/user-${args.userId}-${Date.now()}`;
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
      if (autoRejected) {
        await notify(db, args.userId, "verification", "Tu verificación de credenciales fue rechazada automáticamente: no adjuntaste tu cédula profesional. Adjunta la imagen de tu cédula y vuelve a enviarla.");
      } else {
        const admins = await db.select().from(schema.users).where(eq(schema.users.accountType, "admin"));
        for (const a of admins) {
          await notify(db, a.id, "verification", `Nueva solicitud de verificación (${args.kind === "credentials" ? "credenciales" : args.kind === "identity" ? "identidad" : "documentos"}) del usuario #${args.userId} en espera de tu revisión.`);
        }
      }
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
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await assertAccountActive(db, args.reporterId);
      await enforceRateLimit(db, `user:${args.reporterId}`, "report_target", 10, 60);
      const [r] = await db
        .insert(schema.reports)
        .values({ reporterId: args.reporterId, targetType: args.targetType, targetId: args.targetId, reason: args.reason })
        .returning({ id: schema.reports.id });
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
        requestsReceived = reqs.filter((r) => r.clientId !== args.userId).length;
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
          commissionMxn: z.number(),
          proNetMxn: z.number(),
          paymentReference: z.string(),
          fromStatus: z.string(),
          requestedAt: z.string(),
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
      const nameOf = (id: number) => allUsers.find((u) => u.id === id)?.name ?? "";
      return {
        metrics: {
          users: allUsers.length,
          clients: allUsers.filter((u) => u.accountType === "client").length,
          professionals: allUsers.filter((u) => u.accountType === "professional").length,
          companies: allUsers.filter((u) => u.accountType === "company").length,
          activeSubscriptions: subs.length,
          mrr: subs.reduce((a, s) => a + s.priceMxn, 0),
          requests: allRequests.length,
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
            return {
              contractId: c.id,
              title: c.title,
              clientName: nameOf(c.clientId),
              professionalName: nameOf(c.professionalId),
              amount: pay?.amount ?? c.amount,
              commissionMxn: eff.commission,
              proNetMxn: eff.proNet,
              paymentReference: pay?.reference ?? "",
              fromStatus: c.refundFromStatus,
              requestedAt: c.updatedAt.toISOString(),
            };
          }),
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
      // provider's cédula profesional attached — approving one without
      // it is converted into a rejection with the reason recorded.
      const missingCedula = v.kind === "credentials" && v.cedulaBlobKey === "";
      const decision = args.decision === "approved" && missingCedula ? "rejected" : args.decision;
      const reviewNote = missingCedula && args.decision === "approved"
        ? "Rechazada: no se puede aprobar una verificación de credenciales sin la cédula profesional adjunta."
        : v.reviewNote;
      await db.update(schema.verifications).set({ status: decision, reviewNote }).where(eq(schema.verifications.id, v.id));
      if (decision === "approved") {
        if (v.kind === "identity") {
          await db.update(schema.profiles).set({ identityVerified: true }).where(eq(schema.profiles.userId, v.userId));
        } else {
          await db.update(schema.profiles).set({ credentialsReviewed: true }).where(eq(schema.profiles.userId, v.userId));
        }
      }
      await notify(db, v.userId, "verification", decision === "approved" ? "Tu verificación fue aprobada. Tu insignia ya aparece en tu perfil." : missingCedula ? "Tu verificación de credenciales fue rechazada: falta tu cédula profesional. Adjunta la imagen de tu cédula y vuelve a enviarla." : "Tu verificación fue rechazada. Revisa el detalle y vuelve a enviarla.");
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
      await notify(db, prof.userId, "verification", args.vip ? "KYVA ADMIN te otorgó la distinción KYVA VIP. Ya aparece en tu perfil y en tus tarjetas del marketplace." : "Tu distinción KYVA VIP fue retirada por KYVA ADMIN.");
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  adminSetUserStatus: defineAction({
    description: "Admin suspends or reactivates a user account.",
    request: z.object({
      adminId: z.number().int().positive(),
      userId: z.number().int().positive(),
      status: z.enum(["active", "suspended"]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      // Platform lockout guard: administrator accounts can never be
      // suspended from the panel (not even by another admin).
      const target = await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1);
      if (!target[0]) throw new Error("Usuario no encontrado.");
      if (target[0].accountType === "admin" && args.status === "suspended") {
        throw new Error("Las cuentas administradoras no se pueden suspender desde el panel.");
      }
      await db.update(schema.users).set({ status: args.status }).where(eq(schema.users.id, args.userId));
      ctx.invalidateQueries();
      return { ok: true as const };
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
      await db.update(schema.reports).set({ status: args.status }).where(eq(schema.reports.id, args.reportId));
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
        // Fallback: category keyword detection over the real taxonomy.
        const norm = normalizeText(args.text);
        const hit = CATEGORIES.find(([name]) => norm.includes(normalizeText(name).split(" ")[0]!));
        parsed = { ...parsed, category: hit ? hit[0] : "" };
      }

      const rows = await db.select().from(schema.profiles);
      const en = args.lang === "en";
      const scored: Array<{ p: ProfileRow; score: number; reasons: string[] }> = [];
      for (const p of rows) {
        let score = 0;
        const reasons: string[] = [];
        if (parsed.category && p.category === parsed.category) {
          score += 40;
          reasons.push(en ? `Category: ${p.category}` : `Categoría: ${p.category}`);
        }
        if (parsed.specialty) {
          const hay = normalizeText(`${p.specialties} ${p.headline}`);
          if (textMatches(hay, parsed.specialty)) {
            score += 25;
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
        if (textHit) score += 10;
        if (score > 0) scored.push({ p, score, reasons });
      }
      scored.sort((a, b) => b.score - a.score);
      const top = scored.slice(0, 6);
      const matches = await Promise.all(
        top.map(async (s) => ({ ...(await toProfile(db, s.p, ctx)), score: s.score, reasons: s.reasons })),
      );
      return { parsed, matches };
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
        const base = await toProposal(db, p);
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

  // ---------- KYVA BOOKING ----------

  createBooking: defineAction({
    description: "KYVA BOOKING: creates an appointment request with a professional (date, time, duration, modality) and notifies them.",
    request: z.object({
      clientId: z.number().int().positive(),
      professionalId: z.number().int().positive(),
      profileId: z.number().int().min(0).default(0),
      serviceId: z.number().int().min(0).default(0),
      date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida"),
      time: z.string().trim().regex(/^\d{2}:\d{2}$/, "Hora inválida"),
      durationMin: z.number().int().min(15).max(480).default(60),
      modality: z.enum(["presencial", "remoto"]).default("remoto"),
      note: z.string().trim().max(500).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (args.clientId === args.professionalId) throw new Error("No puedes reservar una cita contigo mismo.");
      await assertAccountActive(db, args.clientId);
      await enforceRateLimit(db, `user:${args.clientId}`, "create_booking", 30, 60);
      const pro = await db.select().from(schema.users).where(eq(schema.users.id, args.professionalId)).limit(1);
      if (!pro[0]) throw new Error("Profesional no encontrado.");
      const [b] = await db
        .insert(schema.bookings)
        .values({
          clientId: args.clientId,
          professionalId: args.professionalId,
          profileId: args.profileId > 0 ? args.profileId : null,
          serviceId: args.serviceId > 0 ? args.serviceId : null,
          date: args.date,
          time: args.time,
          durationMin: args.durationMin,
          modality: args.modality,
          note: args.note,
          status: "pending",
        })
        .returning({ id: schema.bookings.id });
      await notify(db, args.professionalId, "booking", `Nueva solicitud de cita para el ${args.date} a las ${args.time} (${args.durationMin} min, ${args.modality === "remoto" ? "virtual" : "presencial"}). Confírmala en Reservas.`);
      ctx.invalidateQueries();
      return { id: b!.id };
    },
  }),

  listBookings: defineAction({
    description: "Lists the user's appointments (as client and as professional) with both parties' names.",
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
          date: z.string(),
          time: z.string(),
          durationMin: z.number(),
          modality: z.string(),
          note: z.string(),
          status: z.string(),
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
      const out = [];
      for (const b of rows) {
        const client = await db.select().from(schema.users).where(eq(schema.users.id, b.clientId)).limit(1);
        const pro = await db.select().from(schema.users).where(eq(schema.users.id, b.professionalId)).limit(1);
        out.push({
          id: b.id,
          clientId: b.clientId,
          clientName: client[0]?.name ?? "",
          professionalId: b.professionalId,
          professionalName: pro[0]?.name ?? "",
          profileId: b.profileId ?? null,
          date: b.date,
          time: b.time,
          durationMin: b.durationMin,
          modality: b.modality,
          note: b.note,
          status: b.status,
          role: b.clientId === args.userId ? "client" : "professional",
          createdAt: b.createdAt.toISOString(),
        });
      }
      return { bookings: out };
    },
  }),

  updateBooking: defineAction({
    description: "Confirms, reschedules or cancels an appointment; the other party is notified (reminder trail).",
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
        await notify(db, otherId, "booking", `Tu cita del ${b.date} a las ${b.time} fue confirmada. Te recordaremos antes de la sesión.`);
      } else if (args.action === "cancel") {
        await db.update(schema.bookings).set({ status: "cancelled", updatedAt: new Date() }).where(eq(schema.bookings.id, b.id));
        await notify(db, otherId, "booking", `La cita del ${b.date} a las ${b.time} fue cancelada.`);
      } else {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(args.date) || !/^\d{2}:\d{2}$/.test(args.time)) {
          throw new Error("Para reprogramar indica la nueva fecha y hora.");
        }
        await db.update(schema.bookings).set({ status: "rescheduled", date: args.date, time: args.time, updatedAt: new Date() }).where(eq(schema.bookings.id, b.id));
        await notify(db, otherId, "booking", `La cita fue reprogramada al ${args.date} a las ${args.time}.`);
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
      await notify(db, otherId, "workspace", `Nueva tarea en “${c.title}”: ${args.title}`);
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
      await notify(db, otherId, "workspace", `Nuevo entregable en “${c.title}”: ${args.title}. Revísalo en el espacio de trabajo.`);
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
      await notify(db, c.professionalId, "workspace", args.status === "approved"
        ? `El cliente aprobó el entregable “${d.title}” de “${c.title}”.`
        : `El cliente pidió cambios en el entregable “${d.title}” de “${c.title}”.`);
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
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1))[0];
      if (!c || (c.clientId !== args.userId && c.professionalId !== args.userId)) throw new Error("Contratación no encontrada.");
      await assertAccountActive(db, args.userId);
      if (!["paid", "in_progress", "delivered", "completed", "refund_requested"].includes(c.status)) {
        throw new Error("Esta contratación no admite una disputa en su estado actual.");
      }
      const [d] = await db
        .insert(schema.disputes)
        .values({ contractId: c.id, reporterId: args.userId, reason: args.reason, evidence: args.evidence, status: "open" })
        .returning({ id: schema.disputes.id });
      await db.update(schema.contracts).set({ status: "disputed", updatedAt: new Date() }).where(eq(schema.contracts.id, c.id));
      const otherId = c.clientId === args.userId ? c.professionalId : c.clientId;
      await notify(db, otherId, "dispute", `Se abrió un caso KYVA RESOLVE en “${c.title}”. El equipo KYVA revisará los acuerdos y el historial.`);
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
    description: "KYVA ADMIN resolves a KYVA RESOLVE dispute case with a written resolution; both parties are notified.",
    request: z.object({
      adminId: z.number().int().positive(),
      disputeId: z.number().int().positive(),
      resolution: z.string().trim().min(5).max(1200),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const d = (await db.select().from(schema.disputes).where(eq(schema.disputes.id, args.disputeId)).limit(1))[0];
      if (!d) throw new Error("Caso no encontrado.");
      await db.update(schema.disputes).set({ status: "resolved", resolution: args.resolution, updatedAt: new Date() }).where(eq(schema.disputes.id, d.id));
      const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, d.contractId)).limit(1))[0];
      if (c) {
        await notify(db, c.clientId, "dispute", `KYVA RESOLVE emitió una resolución en “${c.title}”: ${args.resolution}`);
        await notify(db, c.professionalId, "dispute", `KYVA RESOLVE emitió una resolución en “${c.title}”: ${args.resolution}`);
      }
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
    description: "KYVA ADMIN approves or rejects a requested contract refund. Approval reverses the test payment in full (100% back to the client, the 5% commission and the 95% professional net reversed, contract marked refunded); rejection restores the contract's previous status. Both parties are notified with the breakdown.",
    request: z.object({
      adminId: z.number().int().positive(),
      contractId: z.number().int().positive(),
      decision: z.enum(["approved", "rejected"]),
      note: z.string().trim().min(3).max(600),
    }),
    response: refundResolutionResponse,
    async handler(ctx, args): Promise<z.infer<typeof refundResolutionResponse>> {
      const db = ctx.db<typeof schema>();
      const admin = await db.select().from(schema.users).where(eq(schema.users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin") throw new Error("Acceso restringido a KYVA ADMIN.");
      const c = (await db.select().from(schema.contracts).where(eq(schema.contracts.id, args.contractId)).limit(1))[0];
      if (!c) throw new Error("Contratación no encontrada.");
      if (c.status !== "refund_requested") throw new Error("Esta contratación no tiene un reembolso en revisión.");
      const money = (n: number) => `$${n.toLocaleString("es-MX")} MXN`;
      if (args.decision === "rejected") {
        const restore = (["paid", "in_progress", "delivered"] as const).includes(c.refundFromStatus as "paid" | "in_progress" | "delivered")
          ? (c.refundFromStatus as typeof c.status)
          : "paid";
        await db
          .update(schema.contracts)
          .set({ status: restore, refundFromStatus: "", updatedAt: new Date() })
          .where(eq(schema.contracts.id, c.id));
        await notify(db, c.clientId, "payment", `KYVA revisó tu solicitud de reembolso de “${c.title}” y no procedió: ${args.note} La contratación continúa en su estado anterior y no se movió dinero. Si no estás de acuerdo, puedes abrir una disputa en KYVA RESOLVE.`);
        await notify(db, c.professionalId, "payment", `KYVA revisó la solicitud de reembolso de “${c.title}” y no procedió: ${args.note} La contratación continúa sin cambios y tu liquidación se mantiene.`);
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
      // One atomic write: the payment flips to refunded and the contract
      // to refunded. Every reader (admin revenue, wallets, histories)
      // totals only confirmed payments, so the reversal is reflected
      // everywhere at once and can never be applied twice — a second
      // resolution attempt fails the status check above.
      await db.batch([
        db.update(schema.payments).set({ status: "refunded_test" }).where(eq(schema.payments.id, pay.id)),
        db.update(schema.contracts).set({ status: "refunded", refundFromStatus: "", updatedAt: new Date() }).where(eq(schema.contracts.id, c.id)),
        // The settlement guarantee is reversed in the same atomic write:
        // a refunded contract leaves no live payout obligation behind.
        db.update(schema.payouts).set({ status: "reversed", updatedAt: new Date() }).where(eq(schema.payouts.paymentId, pay.id)),
      ]);
      await notify(db, c.clientId, "payment", `Reembolso aprobado y ejecutado (entorno de pruebas) en “${c.title}”: se te devolvió el 100% del cargo, ${money(pay.amount)}, a tu método de pago original. Comprobante ${pay.reference}. KYVA no retuvo comisión en este reembolso porque la contratación no se completó. Motivo registrado: ${args.note}`);
      await notify(db, c.professionalId, "payment", `Reembolso ejecutado (entorno de pruebas) en “${c.title}”: se devolvieron ${money(pay.amount)} al cliente y se revirtió tu liquidación neta de ${money(eff.proNet)} (95%); la comisión KYVA de ${money(eff.commission)} (5%) también se devolvió, porque KYVA solo conserva su comisión en contrataciones completadas. Motivo registrado: ${args.note}`);
      ctx.invalidateQueries();
      return { ok: true as const, decision: "approved" as const, refundedAmount: pay.amount, commissionReversed: eff.commission, proNetReversed: eff.proNet };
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
      for (const a of admins) await notify(db, a.id, "support", note);
      ctx.invalidateQueries();
      return { ok: true as const, reference, status };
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
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),
} satisfies ActionsModule;
