// KYVA AGENCY — production runtime adapter for Vercel.
//
// Inside Muse, the platform daemon hosts server/src/actions.ts and
// injects `ctx` (database, blob storage, model inference). On Vercel
// there is no daemon, so this module provides the SAME ctx contract to
// the SAME action handlers, backed by infrastructure the owner
// controls:
//
//   - Database: a libSQL database (Turso) via DATABASE_URL +
//     DATABASE_AUTH_TOKEN. That database is persistent — it survives
//     deploys and function restarts, unlike the function's filesystem.
//     The drizzle migrations are applied once, in order, on first use
//     (tracked in kyva_migrations), and IMMEDIATELY after them — still
//     inside the same first-use initialization, before any action is
//     dispatched — the full catalog is seeded: the 15 categories, the
//     starter professionals, the three showcase profiles and the
//     locked KYVA ADMIN account (ensureCatalogSeed in
//     server/src/actions.ts, the exact same seed code the Muse
//     runtime runs). The seed is idempotent per section, so a first
//     run interrupted halfway heals on the next cold instance instead
//     of leaving the marketplace empty, and a populated database is
//     never duplicated.
//   - Blobs (avatars, banners, cédula images): stored as rows in the
//     same database (kyva_blobs) and served by api/blob.ts, so uploads
//     are persistent too and never live on the ephemeral filesystem.
//   - Inference (KYVA AI MATCH / KYVA BRIEF): used only when the owner
//     sets OPENAI_API_KEY (optionally AI_API_BASE_URL / AI_MODEL for an
//     OpenAI-compatible endpoint). Without a key the call throws and
//     the actions' built-in deterministic fallback answers instead —
//     the marketplace never depends on it.
//   - invalidateQueries / emit: no-ops here; the web client refreshes
//     through its own polling, exactly as it does inside Muse.
//
// No credentials live in this file: every secret arrives through
// Vercel environment variables set by the owner.

import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { z, type Ctx } from "@hatch/space-sdk";
import { Actions, ensureCatalogSeed } from "../../server/src/actions.js";
import * as schema from "../../server/src/schema.js";
import { MIGRATIONS } from "../_migrations.js";

type Db = LibSQLDatabase<typeof schema>;

// ---------- database bootstrap (once per warm function instance) ----------

let readyPromise: Promise<{ client: Client; db: Db }> | null = null;

function databaseUrl(): string {
  const url =
    process.env.DATABASE_URL ??
    process.env.TURSO_DATABASE_URL ??
    "";
  if (url) return url;
  // No persistent database configured: fall back to a local file so the
  // deployment still answers (development / preview). On Vercel this
  // file lives in /tmp and is EPHEMERAL — production must set
  // DATABASE_URL to the owner's Turso database (see DEPLOY-VERCEL.md).
  return process.env.VERCEL ? "file:/tmp/kyva-agency.db" : "file:./kyva-local.db";
}

async function initDatabase(): Promise<{ client: Client; db: Db }> {
  const url = databaseUrl();
  const authToken =
    process.env.DATABASE_AUTH_TOKEN ?? process.env.TURSO_AUTH_TOKEN ?? undefined;
  const client = createClient(authToken ? { url, authToken } : { url });

  // Adapter-owned tables (never part of the app schema): the record of
  // applied migrations and the persistent blob store.
  await client.execute(
    "CREATE TABLE IF NOT EXISTS kyva_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)",
  );
  await client.execute(
    "CREATE TABLE IF NOT EXISTS kyva_blobs (key TEXT PRIMARY KEY, content_type TEXT NOT NULL DEFAULT '', data_base64 TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)",
  );

  const appliedRows = await client.execute("SELECT name FROM kyva_migrations");
  const applied = new Set(appliedRows.rows.map((r) => String(r.name)));
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.name)) continue;
    const statements = migration.sql
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const statement of statements) {
      try {
        await client.execute(statement);
      } catch (err) {
        // Heal, never brick: if a previous boot died halfway through
        // this migration (serverless timeout, transient network error),
        // its first statements are already applied but the migration
        // was never recorded — re-running it verbatim would throw on
        // the very first CREATE TABLE / ADD COLUMN and fail EVERY
        // request on every future instance. DDL that is already in
        // place ("table/index already exists", "duplicate column") is
        // therefore treated as applied and the migration continues;
        // any other error still aborts the boot loudly.
        const message = err instanceof Error ? err.message : String(err);
        if (/already exists|duplicate column/i.test(message)) continue;
        throw err;
      }
    }
    await client.execute({
      sql: "INSERT INTO kyva_migrations (name, applied_at) VALUES (?, ?)",
      args: [migration.name, Date.now()],
    });
  }

  const db = drizzle(client, { schema });

  // Automatic catalog bootstrap on first use: with the schema in place,
  // seed the catalog (categories, starter + showcase professionals,
  // locked admin account) before the first action is dispatched, so no
  // client call has to trigger it and the marketplace never opens
  // empty on a fresh production database. Fail-soft on purpose: a seed
  // error is logged and the request still proceeds — the seed is
  // idempotent per section, the read/write actions re-run it on their
  // own calls, and the next cold instance retries whatever is missing.
  try {
    await ensureCatalogSeed(db as unknown as Parameters<typeof ensureCatalogSeed>[0]);
  } catch (err) {
    console.error(
      "kyva: catalog seed did not complete on this instance; it will be retried on demand.",
      err instanceof Error ? err.message : err,
    );
  }

  return { client, db };
}

function getDatabase(): Promise<{ client: Client; db: Db }> {
  if (!readyPromise) {
    readyPromise = initDatabase().catch((err) => {
      // A failed boot must not poison the warm instance forever: the
      // next request retries (e.g. after the owner fixes DATABASE_URL).
      readyPromise = null;
      throw err;
    });
  }
  return readyPromise;
}

// ---------- blob storage (rows in the same persistent database) ----------

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function blobDataToBytes(data: unknown): Promise<Uint8Array> {
  if (typeof data === "string") return new TextEncoder().encode(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    return new Uint8Array(await data.arrayBuffer());
  }
  throw new Error("Unsupported blob payload type.");
}

function makeBlobs(client: Client) {
  return {
    async put(key: string, data: unknown, options?: { contentType?: string }) {
      const bytes = await blobDataToBytes(data);
      await client.execute({
        sql: "INSERT INTO kyva_blobs (key, content_type, data_base64, size, updated_at) VALUES (?, ?, ?, ?, ?) " +
          "ON CONFLICT(key) DO UPDATE SET content_type = excluded.content_type, data_base64 = excluded.data_base64, size = excluded.size, updated_at = excluded.updated_at",
        args: [key, options?.contentType ?? "", bytesToBase64(bytes), bytes.length, Date.now()],
      });
    },
    async getUrl(key: string) {
      // Served by api/blob.ts from the same deployment, so the URL is a
      // root-relative path that works on any domain the app is served
      // from (production, preview, custom domain).
      return `/api/blob?key=${encodeURIComponent(key)}`;
    },
    async delete(key: string) {
      await client.execute({ sql: "DELETE FROM kyva_blobs WHERE key = ?", args: [key] });
    },
    async head(key: string) {
      const res = await client.execute({
        sql: "SELECT content_type, size, updated_at FROM kyva_blobs WHERE key = ?",
        args: [key],
      });
      const row = res.rows[0];
      if (!row) return null;
      const updated = Number(row.updated_at);
      return {
        key,
        contentType: String(row.content_type ?? ""),
        size: Number(row.size ?? 0),
        sizeBytes: Number(row.size ?? 0),
        etag: "",
        visibility: "private" as const,
        createdAtMs: updated,
        updatedAtMs: updated,
        public: false,
      };
    },
    async list(prefix?: string) {
      const res = prefix
        ? await client.execute({
            sql: "SELECT key, content_type, size, updated_at FROM kyva_blobs WHERE key LIKE ? ORDER BY key",
            args: [`${prefix}%`],
          })
        : await client.execute(
            "SELECT key, content_type, size, updated_at FROM kyva_blobs ORDER BY key",
          );
      return res.rows.map((row) => {
        const updated = Number(row.updated_at);
        return {
          key: String(row.key),
          contentType: String(row.content_type ?? ""),
          size: Number(row.size ?? 0),
          sizeBytes: Number(row.size ?? 0),
          etag: "",
          visibility: "private" as const,
          createdAtMs: updated,
          updatedAtMs: updated,
          public: false,
        };
      });
    },
  };
}

export async function readBlob(
  key: string,
): Promise<{ contentType: string; bytes: Uint8Array } | null> {
  const { client } = await getDatabase();
  const res = await client.execute({
    sql: "SELECT content_type, data_base64 FROM kyva_blobs WHERE key = ?",
    args: [key],
  });
  const row = res.rows[0];
  if (!row) return null;
  return {
    contentType: String(row.content_type ?? "application/octet-stream"),
    bytes: base64ToBytes(String(row.data_base64 ?? "")),
  };
}

// ---------- model inference (optional, owner's own API key) ----------

async function inferenceComplete(
  prompt: string,
  options: {
    schema: z.ZodType;
    system?: string;
    images?: Array<{ dataBase64: string; mimeType: string }>;
    timeout_secs?: number;
  },
): Promise<unknown> {
  const apiKey = process.env.OPENAI_API_KEY ?? process.env.AI_API_KEY ?? "";
  if (!apiKey) {
    // No model configured in this deployment: the AI actions catch
    // this and answer with their deterministic fallback over the real
    // catalog data, so AI MATCH / BRIEF keep working.
    throw new Error("Model inference is not configured in this deployment.");
  }
  const baseUrl = (process.env.AI_API_BASE_URL ?? "https://api.openai.com/v1").replace(/\/+$/, "");
  const model = process.env.AI_MODEL ?? "gpt-4o-mini";
  const toJSONSchema = (z as unknown as { toJSONSchema?: (s: z.ZodType) => Record<string, unknown> }).toJSONSchema;
  if (!toJSONSchema) throw new Error("JSON Schema conversion is unavailable.");
  const jsonSchema = { ...toJSONSchema(options.schema) };
  delete jsonSchema.$schema;

  const userContent: unknown[] = [{ type: "text", text: prompt }];
  for (const img of options.images ?? []) {
    userContent.push({
      type: "image_url",
      image_url: { url: `data:${img.mimeType};base64,${img.dataBase64}` },
    });
  }
  const messages: Array<{ role: string; content: unknown }> = [];
  if (options.system) messages.push({ role: "system", content: options.system });
  messages.push({ role: "user", content: userContent.length === 1 ? prompt : userContent });

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      response_format: {
        type: "json_schema",
        json_schema: { name: "kyva_result", schema: jsonSchema, strict: false },
      },
    }),
    signal: AbortSignal.timeout((options.timeout_secs ?? 30) * 1000),
  });
  if (!res.ok) throw new Error(`Inference provider answered ${res.status}.`);
  const payload = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  if (!content) throw new Error("Inference provider returned no content.");
  return options.schema.parse(JSON.parse(content));
}

// ---------- ctx + action dispatch (the daemon's job, replicated) ----------

function makeCtx(client: Client, db: Db): Ctx {
  const unavailable = (what: string) => async (): Promise<never> => {
    throw new Error(`${what} is not available in the Vercel runtime.`);
  };
  const ctx = {
    slug: "kyva-agency",
    invocationId: `vercel-${Date.now()}-${Math.floor(Math.random() * 1e9)}`,
    spaceDir: "",
    db: () => db,
    blobs: makeBlobs(client),
    inference: { complete: inferenceComplete },
    agent: {
      spawnTask: unavailable("ctx.agent"),
      sendTask: unavailable("ctx.agent"),
      taskStatus: unavailable("ctx.agent"),
    },
    tool: {},
    emit: () => {},
    invalidateQueries: () => {},
    executePrivileged: unavailable("Privileged contracts"),
  };
  return ctx as unknown as Ctx;
}

export type DispatchResult = { status: number; body: Record<string, unknown> };

function zodIssuesMessage(err: unknown): string {
  const issues = (err as { issues?: Array<{ path?: unknown[]; message?: string }> }).issues;
  if (Array.isArray(issues) && issues.length > 0) {
    return issues
      .map((i) => {
        const path = Array.isArray(i.path) && i.path.length > 0 ? `${i.path.join(".")}: ` : "";
        return `${path}${i.message ?? "invalid value"}`;
      })
      .join("; ");
  }
  return err instanceof Error ? err.message : "Invalid arguments.";
}

export async function dispatchAction(actionName: string, rawArgs: unknown): Promise<DispatchResult> {
  const def = (Actions as unknown as Record<string, {
    request: z.ZodType;
    response: z.ZodType;
    handler: (ctx: Ctx, args: never) => Promise<unknown>;
  }>)[actionName];
  if (!def || typeof def.handler !== "function") {
    return { status: 404, body: { error: `Unknown action: ${actionName}` } };
  }

  let args: unknown;
  try {
    args = def.request.parse(rawArgs ?? {});
  } catch (err) {
    return { status: 400, body: { error: `invalid args: ${zodIssuesMessage(err)}` } };
  }

  try {
    const { client, db } = await getDatabase();
    const ctx = makeCtx(client, db);
    const result = await def.handler(ctx, args as never);
    try {
      const validated = def.response.parse(result);
      return { status: 200, body: { data: validated } };
    } catch {
      // The handler produced data its own response schema rejects.
      // The Muse runtime would surface an error; in production we
      // still return the handler's data rather than failing the whole
      // request, and log the mismatch for the owner.
      console.error(`kyva: response schema mismatch in action ${actionName}`);
      return { status: 200, body: { data: result } };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unexpected server error.";
    const firstLine = message.split("\n")[0]?.slice(0, 500) ?? "Unexpected server error.";
    return { status: 500, body: { error: firstLine } };
  }
}
