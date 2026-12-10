// KYVA API PÚBLICA v1 (fase 5) — núcleo compartido.
//
// Los handlers serverless de Vercel (api/v1/*.ts) son envoltorios
// delgados sobre `handlePublicApi`; el mismo núcleo lo usa la
// batería de verificación en sandbox, así que lo probado es lo
// desplegado. Solo lectura, solo datos públicos del marketplace:
//
//   GET /api/v1/health         — estado, sin clave.
//   GET /api/v1/professionals — catálogo, con clave.
//   GET /api/v1/professionals/:id
//   GET /api/v1/requests      — solicitudes abiertas, con clave.
//   GET /api/v1/requests/:id
//   GET /api/v1/categories    — taxonomía, con clave.
//
// Autenticación: `Authorization: Bearer kyva_live_…` (la clave
// completa solo existe en manos de su dueño; en la BD solo vive su
// SHA-256 con sal, migración 0053). Límites por clave: 100
// peticiones por minuto y 10,000 por día (migración 0054); al
// superarlos la respuesta es 429 con X-RateLimit-* y Retry-After.
//
// Privacidad: NUNCA se expone email, teléfono, documentos
// (cédula/INE), saldos de wallet, datos de contratos ni de pagos.
// Solo lo que el marketplace ya muestra en público: nombre y
// negocio del profesional, categoría, precios desde, reseñas
// agregadas y solicitudes abiertas con el nombre del solicitante.

import { and, desc, eq } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "../../server/src/schema.js";

export const PUBLIC_API_VERSION = "v1";
export const PUBLIC_API_MINUTE_LIMIT = 100;
export const PUBLIC_API_DAY_LIMIT = 10_000;
export const PUBLIC_API_MAX_KEYS_PER_USER = 5;

type Db = LibSQLDatabase<typeof schema>;

export type PublicApiRequest = {
  method: string;
  /** Path sin query, p. ej. "/api/v1/professionals/12". */
  path: string;
  query: Record<string, string | string[] | undefined>;
  authorization?: string;
};

export type PublicApiResponse = {
  status: number;
  headers: Record<string, string>;
  body: unknown;
};

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function q(query: Record<string, string | string[] | undefined>, name: string): string {
  const v = query[name];
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

function parsePagination(query: Record<string, string | string[] | undefined>): {
  limit: number;
  offset: number;
  error?: string;
} {
  const rawLimit = q(query, "limit");
  const rawOffset = q(query, "offset");
  const limit = rawLimit === "" ? 20 : Number(rawLimit);
  const offset = rawOffset === "" ? 0 : Number(rawOffset);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return { limit: 20, offset: 0, error: "limit debe ser un número entero entre 1 y 100." };
  }
  if (!Number.isInteger(offset) || offset < 0) {
    return { limit, offset: 0, error: "offset debe ser un número entero mayor o igual a 0." };
  }
  return { limit, offset };
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function err(status: number, code: string, message: string, extraHeaders: Record<string, string> = {}): PublicApiResponse {
  return {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extraHeaders },
    body: { error: { code, message } },
  };
}

function ok(body: unknown, rate: { minuteRemaining: number; dayRemaining: number }): PublicApiResponse {
  return {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-ratelimit-limit-minute": String(PUBLIC_API_MINUTE_LIMIT),
      "x-ratelimit-remaining-minute": String(rate.minuteRemaining),
      "x-ratelimit-limit-day": String(PUBLIC_API_DAY_LIMIT),
      "x-ratelimit-remaining-day": String(rate.dayRemaining),
    },
    body,
  };
}

type ApiKeyRow = typeof schema.apiKeys.$inferSelect;

/** Resuelve la clave Bearer a su fila activa, o null cuando no vale. */
async function resolveApiKey(db: Db, authorization: string | undefined): Promise<ApiKeyRow | null> {
  if (!authorization || !authorization.startsWith("Bearer ")) return null;
  const key = authorization.slice("Bearer ".length).trim();
  if (!key.startsWith("kyva_live_") && !key.startsWith("kyva_test_")) return null;
  if (key.length !== 42) return null; // prefijo (10) + 32 hex
  const prefix = key.slice(0, 18);
  const candidates = await db
    .select()
    .from(schema.apiKeys)
    .where(and(eq(schema.apiKeys.keyPrefix, prefix), eq(schema.apiKeys.status, "active")));
  for (const row of candidates) {
    const hash = await sha256Hex(`${row.keySalt}:${key}`);
    if (safeEqual(hash, row.keyHash)) return row;
  }
  return null;
}

/**
 * Cuenta esta llamada en los contadores por minuto y por día.
 * Devuelve los restantes, o null + segundos de espera cuando se
 * superó un límite (la llamada que supera el límite NO se cuenta
 * como uso válido: el contador queda en el tope).
 */
async function checkRateLimit(db: Db, keyId: number, now: Date): Promise<
  | { allowed: true; minuteRemaining: number; dayRemaining: number }
  | { allowed: false; retryAfterSec: number; minuteRemaining: number; dayRemaining: number }
> {
  const minuteStart = Math.floor(now.getTime() / 60000) * 60000;
  const day = now.toISOString().slice(0, 10);
  const minuteRows = await db
    .select()
    .from(schema.apiKeyMinuteUsage)
    .where(and(eq(schema.apiKeyMinuteUsage.apiKeyId, keyId), eq(schema.apiKeyMinuteUsage.windowStart, minuteStart)))
    .limit(1);
  const dayRows = await db
    .select()
    .from(schema.apiKeyDailyUsage)
    .where(and(eq(schema.apiKeyDailyUsage.apiKeyId, keyId), eq(schema.apiKeyDailyUsage.day, day)))
    .limit(1);
  const minuteCount = minuteRows[0]?.requestCount ?? 0;
  const dayCount = dayRows[0]?.requestCount ?? 0;
  if (minuteCount >= PUBLIC_API_MINUTE_LIMIT) {
    const retryAfterSec = Math.ceil((minuteStart + 60000 - now.getTime()) / 1000);
    return { allowed: false, retryAfterSec: Math.max(1, retryAfterSec), minuteRemaining: 0, dayRemaining: Math.max(0, PUBLIC_API_DAY_LIMIT - dayCount) };
  }
  if (dayCount >= PUBLIC_API_DAY_LIMIT) {
    const endOfDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((endOfDay - now.getTime()) / 1000)), minuteRemaining: Math.max(0, PUBLIC_API_MINUTE_LIMIT - minuteCount), dayRemaining: 0 };
  }
  if (minuteRows[0]) {
    await db.update(schema.apiKeyMinuteUsage).set({ requestCount: minuteCount + 1 }).where(eq(schema.apiKeyMinuteUsage.id, minuteRows[0].id));
  } else {
    await db.insert(schema.apiKeyMinuteUsage).values({ apiKeyId: keyId, windowStart: minuteStart, requestCount: 1 });
  }
  if (dayRows[0]) {
    await db.update(schema.apiKeyDailyUsage).set({ requestCount: dayCount + 1 }).where(eq(schema.apiKeyDailyUsage.id, dayRows[0].id));
  } else {
    await db.insert(schema.apiKeyDailyUsage).values({ apiKeyId: keyId, day: day, requestCount: 1 });
  }
  return {
    allowed: true,
    minuteRemaining: PUBLIC_API_MINUTE_LIMIT - (minuteCount + 1),
    dayRemaining: PUBLIC_API_DAY_LIMIT - (dayCount + 1),
  };
}

// ---------- proyecciones públicas (solo lo que el marketplace muestra) ----------

async function publicProfessional(db: Db, p: typeof schema.profiles.$inferSelect) {
  const owner = (await db.select().from(schema.users).where(eq(schema.users.id, p.userId)).limit(1))[0];
  const reviews = await db.select().from(schema.reviews).where(eq(schema.reviews.professionalId, p.userId));
  const suspendedAuthors = new Set(
    (await db.select().from(schema.users)).filter((u) => u.status === "suspended").map((u) => u.id),
  );
  const liveReviews = reviews.filter((r) => !suspendedAuthors.has(r.clientId));
  const rating =
    liveReviews.length === 0
      ? null
      : Math.round(
          (liveReviews.reduce((a, r) => a + (r.quality + r.communication + r.professionalism + r.punctuality) / 4, 0) /
            liveReviews.length) *
            10,
        ) / 10;
  const completed = (
    await db
      .select()
      .from(schema.contracts)
      .where(and(eq(schema.contracts.professionalId, p.userId), eq(schema.contracts.status, "completed")))
  ).length;
  const services = await db
    .select()
    .from(schema.services)
    .where(and(eq(schema.services.profileId, p.id), eq(schema.services.active, true)))
    .orderBy(desc(schema.services.id));
  return {
    id: p.id,
    name: owner?.name ?? "",
    businessName: p.businessName,
    headline: p.headline,
    category: p.category,
    specialties: p.specialties ? p.specialties.split(",").map((s) => s.trim()).filter(Boolean) : [],
    bio: p.bio,
    location: p.location,
    country: p.country,
    modality: p.modality,
    priceFromMxn: p.priceFrom,
    yearsExperience: p.yearsExperience,
    availableToday: p.availableToday,
    availabilityStatus: p.availabilityStatus,
    responseTime: p.responseTime,
    identityVerified: p.identityVerified,
    credentialsReviewed: p.credentialsReviewed,
    isVip: p.isVip,
    isPro: p.isPro,
    avatarUrl: owner?.avatarBlobKey ? `/api/blob?key=${encodeURIComponent(owner.avatarBlobKey)}` : "",
    rating,
    reviewCount: liveReviews.length,
    completedContracts: completed,
    services: services.map((s) => ({
      id: s.id,
      title: s.title,
      description: s.description,
      priceMxn: s.price,
      billingType: s.billingType,
      deliveryTime: s.deliveryTime,
    })),
  };
}

async function publicRequest(db: Db, r: typeof schema.requests.$inferSelect) {
  const client = (await db.select().from(schema.users).where(eq(schema.users.id, r.clientId)).limit(1))[0];
  const proposals = await db.select().from(schema.proposals).where(eq(schema.proposals.requestId, r.id));
  return {
    id: r.id,
    clientName: client?.name ?? "",
    title: r.title,
    category: r.category,
    specialty: r.specialty,
    description: r.description,
    budgetMxn: r.budget,
    location: r.location,
    country: r.country,
    modality: r.modality,
    urgency: r.urgency,
    desiredDate: r.desiredDate,
    status: r.status,
    proposalCount: proposals.length,
    createdAt: r.createdAt.toISOString(),
  };
}

// ---------- despacho ----------

export async function handlePublicApi(db: Db, req: PublicApiRequest): Promise<PublicApiResponse> {
  const now = new Date();
  const path = req.path.replace(/\/+$/, "") || "/";
  const segments = path.split("/").filter(Boolean); // ["api","v1","professionals","12"]
  if (req.method !== "GET") {
    return err(405, "method_not_allowed", "La API pública v1 solo acepta GET en esta fase.");
  }
  if (segments.length < 3 || segments[0] !== "api" || segments[1] !== "v1") {
    return err(404, "not_found", "Ruta no encontrada en la API pública v1.");
  }
  const resource = segments[2];
  const idRaw = segments[3];
  const id = idRaw !== undefined ? Number(idRaw) : NaN;
  if (idRaw !== undefined && (!Number.isInteger(id) || id <= 0)) {
    return err(400, "bad_request", "El id debe ser un número entero mayor que 0.");
  }

  // Salud: pública, sin clave, sin contar en el límite.
  if (resource === "health" && segments.length === 3) {
    return {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      body: { status: "ok", service: "kyva-agency", version: PUBLIC_API_VERSION, time: now.toISOString() },
    };
  }

  // Todo lo demás exige clave válida (401 sin ella, 401 con una
  // revocada o inventada: no se distingue, para no filtrar nada).
  const apiKey = await resolveApiKey(db, req.authorization);
  if (!apiKey) {
    return err(401, "unauthorized", "Falta una clave de API válida. Envía Authorization: Bearer kyva_live_… (créala en tu cuenta, en Claves de API).");
  }
  if (apiKey.scope !== "read") {
    return err(403, "forbidden", "Esta clave no tiene permiso de lectura.");
  }
  const rate = await checkRateLimit(db, apiKey.id, now);
  if (!rate.allowed) {
    return err(429, "rate_limited", "Límite de peticiones superado para esta clave. Espera un poco y vuelve a intentarlo.", {
      "x-ratelimit-limit-minute": String(PUBLIC_API_MINUTE_LIMIT),
      "x-ratelimit-remaining-minute": String(rate.minuteRemaining),
      "x-ratelimit-limit-day": String(PUBLIC_API_DAY_LIMIT),
      "x-ratelimit-remaining-day": String(rate.dayRemaining),
      "retry-after": String(rate.retryAfterSec),
    });
  }
  // Marca el último uso (sin bloquear la llamada si falla).
  try {
    await db.update(schema.apiKeys).set({ lastUsedAt: now }).where(eq(schema.apiKeys.id, apiKey.id));
  } catch {
    // ignore
  }
  const remaining = { minuteRemaining: rate.minuteRemaining, dayRemaining: rate.dayRemaining };

  if (resource === "categories" && segments.length === 3) {
    const rows = await db.select().from(schema.categories).orderBy(schema.categories.name);
    return ok(
      { data: rows.map((c) => ({ id: c.id, name: c.name, slug: c.slug, blurb: c.blurb })) },
      remaining,
    );
  }

  if (resource === "professionals") {
    if (segments.length === 4) {
      const rows = await db.select().from(schema.profiles).where(eq(schema.profiles.id, id)).limit(1);
      const p = rows[0];
      if (!p) return err(404, "not_found", "Profesional no encontrado.");
      const owner = (await db.select().from(schema.users).where(eq(schema.users.id, p.userId)).limit(1))[0];
      if (owner?.status === "suspended") return err(404, "not_found", "Profesional no encontrado.");
      return ok({ data: await publicProfessional(db, p) }, remaining);
    }
    if (segments.length !== 3) return err(404, "not_found", "Ruta no encontrada en la API pública v1.");
    const { limit, offset, error } = parsePagination(req.query);
    if (error) return err(400, "bad_request", error);
    const category = q(req.query, "category");
    const country = q(req.query, "country");
    const query = q(req.query, "query").trim();
    const allUsers = await db.select().from(schema.users);
    const suspendedIds = new Set(allUsers.filter((u) => u.status === "suspended").map((u) => u.id));
    const all = await db.select().from(schema.profiles);
    const filtered = all.filter((p) => {
      if (suspendedIds.has(p.userId)) return false;
      if (category && p.category !== category) return false;
      if (country && normalize(p.country) !== normalize(country)) return false;
      if (query) {
        const ownerName = allUsers.find((u) => u.id === p.userId)?.name ?? "";
        const hay = `${ownerName} ${p.businessName} ${p.headline} ${p.category} ${p.specialties} ${p.location}`;
        if (!normalize(hay).includes(normalize(query))) return false;
      }
      return true;
    });
    const total = filtered.length;
    const page = filtered.slice(offset, offset + limit);
    const data = [];
    for (const p of page) data.push(await publicProfessional(db, p));
    return ok({ data, pagination: { limit, offset, total, hasMore: offset + data.length < total } }, remaining);
  }

  if (resource === "requests") {
    if (segments.length === 4) {
      const rows = await db.select().from(schema.requests).where(eq(schema.requests.id, id)).limit(1);
      const r = rows[0];
      if (!r || r.status !== "open") return err(404, "not_found", "Solicitud no encontrada.");
      const owner = (await db.select().from(schema.users).where(eq(schema.users.id, r.clientId)).limit(1))[0];
      if (owner?.status === "suspended") return err(404, "not_found", "Solicitud no encontrada.");
      return ok({ data: await publicRequest(db, r) }, remaining);
    }
    if (segments.length !== 3) return err(404, "not_found", "Ruta no encontrada en la API pública v1.");
    const { limit, offset, error } = parsePagination(req.query);
    if (error) return err(400, "bad_request", error);
    const category = q(req.query, "category");
    const country = q(req.query, "country");
    const query = q(req.query, "query").trim();
    const allUsers = await db.select().from(schema.users);
    const suspendedIds = new Set(allUsers.filter((u) => u.status === "suspended").map((u) => u.id));
    const all = await db
      .select()
      .from(schema.requests)
      .where(eq(schema.requests.status, "open"))
      .orderBy(desc(schema.requests.id));
    const filtered = all.filter((r) => {
      if (suspendedIds.has(r.clientId)) return false;
      if (category && r.category !== category) return false;
      if (country && normalize(r.country) !== normalize(country)) return false;
      if (query && !normalize(`${r.title} ${r.description} ${r.specialty} ${r.location}`).includes(normalize(query))) return false;
      return true;
    });
    const total = filtered.length;
    const page = filtered.slice(offset, offset + limit);
    const data = [];
    for (const r of page) data.push(await publicRequest(db, r));
    return ok({ data, pagination: { limit, offset, total, hasMore: offset + data.length < total } }, remaining);
  }

  return err(404, "not_found", "Ruta no encontrada en la API pública v1.");
}
