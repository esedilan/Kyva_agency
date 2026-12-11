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
//     (tracked in kyva_migrations). Right after them, a schema-
//     convergence pass (repairSchemaDrift below) compares the ACTUAL
//     schema against every table/index/column the bundle promises and
//     applies any missing DDL directly — the migration record alone
//     proved it can claim objects the schema never received, and no
//     name-based check can see that. Then — still inside the same
//     first-use initialization, before any action is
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
import { eq } from "drizzle-orm";
import { z, type Ctx } from "@hatch/space-sdk";
import { Actions, ensureCatalogSeed } from "../../server/src/actions.js";
import * as schema from "../../server/src/schema.js";
import { MIGRATIONS } from "../_migrations.js";
import {
  EXPECTED_MIGRATIONS,
  EXPECTED_MIGRATION_COUNT,
} from "../_migration-manifest.js";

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

// ---------- boot-time schema convergence (actual-schema repair) ----------
// The second half of the 2026-12-07 incident, found on 2026-12-07
// 22:39 CST: even with the bundle fixed and deployed, production kept
// showing an empty marketplace. The migration applier and the guard
// below both key on NAMES — the bundle's list, the manifest's list and
// kyva_migrations' records — and all three can agree while the REAL
// schema diverges: a migration file that grows after an earlier,
// shorter version of it was already recorded under the same name is
// never re-applied, so the record claims columns and tables the schema
// does not have. Every full select then throws ("no such column:
// referral_code"), the seed dies at its first user lookup, and the
// client renders honest empty states over a full database.
//
// This pass therefore ignores the record entirely and converges the
// ACTUAL schema: it derives every table, index and added column the
// bundle's migrations promise, checks each one against sqlite_master /
// PRAGMA table_info, and applies the DDL of anything missing, in
// bundle order. Data statements (INSERT / UPDATE) are NEVER replayed —
// only CREATE / ALTER DDL, whose "already exists / duplicate column"
// errors are the proof the object was already there. Repairs are
// logged loudly; a repair that fails with any other error is logged
// and the boot continues (the admin diagnostics surface it) rather
// than bricking the site.

type DdlExpectation =
  | { kind: "table"; name: string; statement: string }
  | { kind: "index"; name: string; statement: string }
  | { kind: "column"; table: string; column: string; statement: string };

function ddlExpectations(): DdlExpectation[] {
  const out: DdlExpectation[] = [];
  for (const migration of MIGRATIONS) {
    for (const raw of migration.sql.split("--> statement-breakpoint")) {
      const s = raw.trim();
      if (!s) continue;
      const drop = /^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?[`"]?(\w+)[`"]?/i.exec(s);
      if (drop) {
        // A table created by an earlier migration and dropped later
        // (0001's `entries`, dropped by 0002) must never be "repaired"
        // back into existence.
        for (let i = out.length - 1; i >= 0; i--) {
          const e = out[i]!;
          if (e.kind === "table" && e.name === drop[1]) out.splice(i, 1);
        }
        continue;
      }
      const table = /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"]?(\w+)[`"]?/i.exec(s);
      if (table) {
        out.push({ kind: "table", name: table[1]!, statement: s });
        continue;
      }
      const index = /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"]?(\w+)[`"]?/i.exec(s);
      if (index) {
        out.push({ kind: "index", name: index[1]!, statement: s });
        continue;
      }
      const column = /^ALTER\s+TABLE\s+[`"]?(\w+)[`"]?\s+ADD\s+COLUMN\s+[`"]?(\w+)[`"]?/i.exec(s);
      if (column) {
        out.push({ kind: "column", table: column[1]!, column: column[2]!, statement: s });
        continue;
      }
    }
  }
  return out;
}

async function repairSchemaDrift(client: Client): Promise<void> {
  const expectations = ddlExpectations();
  const masterRows = await client.execute(
    "SELECT type, name FROM sqlite_master WHERE type IN ('table', 'index')",
  );
  const existing = new Set(masterRows.rows.map((r) => `${String(r.type)}:${String(r.name)}`));
  const columnCache = new Map<string, Set<string>>();
  const columnsOf = async (table: string): Promise<Set<string>> => {
    const cached = columnCache.get(table);
    if (cached) return cached;
    const rows = await client.execute(`PRAGMA table_info(${table})`);
    const cols = new Set(rows.rows.map((r) => String(r.name)));
    columnCache.set(table, cols);
    return cols;
  };

  const repairs: string[] = [];
  const failures: string[] = [];
  for (const e of expectations) {
    let missing = false;
    let label = "";
    if (e.kind === "table") {
      label = `table ${e.name}`;
      missing = !existing.has(`table:${e.name}`);
    } else if (e.kind === "index") {
      label = `index ${e.name}`;
      missing = !existing.has(`index:${e.name}`);
    } else {
      label = `column ${e.table}.${e.column}`;
      if (!existing.has(`table:${e.table}`)) continue; // its CREATE above handles the base shape; its own ADD COLUMNs follow in order
      missing = !(await columnsOf(e.table)).has(e.column);
    }
    if (!missing) continue;
    try {
      await client.execute(e.statement);
      repairs.push(label);
      if (e.kind === "table") existing.add(`table:${e.name}`);
      if (e.kind === "index") existing.add(`index:${e.name}`);
      if (e.kind === "column") columnCache.delete(e.table);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/already exists|duplicate column/i.test(message)) continue; // raced into place — that is the goal state
      failures.push(`${label}: ${message}`);
    }
  }

  if (repairs.length > 0 || failures.length > 0) {
    console.error("");
    console.error("================================================================");
    console.error("  KYVA SCHEMA CONVERGENCE — THE REAL SCHEMA DIVERGED FROM ITS RECORD");
    console.error("================================================================");
    for (const r of repairs) console.error(`  repaired: ${r}`);
    for (const f of failures) console.error(`  FAILED:   ${f}`);
    console.error("");
    console.error("  kyva_migrations claimed these objects were applied but the");
    console.error("  actual schema did not have them. Missing DDL has been applied");
    console.error("  directly; data statements are never replayed.");
    console.error("================================================================");
    console.error("");
    return;
  }
  console.log(
    `kyva: schema convergence OK — the actual schema holds all ${expectations.length} tables, indexes and columns the bundle promises.`,
  );
}

// ---------- startup migration-coverage guard ----------
// Permanent protection against the 2026-12-07 empty-marketplace
// incident, whose root cause was a STALE migration bundle: the
// deployed api/_migrations.ts stopped at 0013 while the code already
// selected columns from 0014–0016, so every read failed and the client
// rendered honest empty states over a full database. The build-time
// guard (scripts/check-migrations.mjs) now fails any build whose
// bundle drifts from drizzle/; this runtime check is the second line
// of defense for a bundle that reaches production by any other path
// (a hand-copied deploy, a skipped build step).
//
// The guard compares THREE sources, because any two can be stale in
// the same way: the first version of this guard compared only the
// bundle against the database's kyva_migrations record — and in the
// exact production state of the incident (bundle at 0013, database
// also at 0013) the two agreed and it logged "migration guard OK"
// over the broken deployment. The third source is the independent
// expectation: api/_migration-manifest.ts, generated at build time
// from drizzle/ (scripts/gen-migration-manifest.mjs), carrying the
// expected migration list, count and the SHA-256 of every migration's
// exact SQL. On every cold start the bundle must match the manifest
// name-by-name AND hash-by-hash, be internally consistent (no
// numbering gaps, no duplicates), and match the database's recorded
// migrations exactly — otherwise it SHOUTS in the server log instead
// of ever letting the site serve silent empty states. It never
// throws: the tolerant applier above has already healed everything
// the bundle knows about, and a loud log the owner can see beats a
// bricked site.

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

async function verifyMigrationCoverage(client: Client): Promise<void> {
  const problems: string[] = [];

  const bundleNames = MIGRATIONS.map((m) => m.name);
  if (new Set(bundleNames).size !== bundleNames.length) {
    problems.push("the bundle contains duplicated migration entries");
  }
  bundleNames.forEach((name, i) => {
    const num = Number.parseInt(name.slice(0, 4), 10);
    if (num !== i + 1) {
      problems.push(
        `numbering gap in the bundle: expected migration ${String(i + 1).padStart(4, "0")}, found ${name}`,
      );
    }
  });

  // --- bundle vs the independent build-time manifest ---
  // This is the check that closes the original hole: the manifest is
  // generated from drizzle/ at build time and owes nothing to the
  // bundle or the database, so a stale bundle is caught even when the
  // database was migrated by that same stale bundle and matches it.
  if (EXPECTED_MIGRATIONS.length !== EXPECTED_MIGRATION_COUNT) {
    problems.push(
      `the expected-migrations manifest is internally inconsistent: it lists ${EXPECTED_MIGRATIONS.length} migrations but declares a count of ${EXPECTED_MIGRATION_COUNT} — regenerate it (bun run build:api-assets)`,
    );
  }
  if (bundleNames.length !== EXPECTED_MIGRATION_COUNT) {
    problems.push(
      `the bundle carries ${bundleNames.length} migrations but the build-time manifest expects ${EXPECTED_MIGRATION_COUNT} — the bundle is STALE (or the manifest was not regenerated with it)`,
    );
  }
  const expectedNames = EXPECTED_MIGRATIONS.map((m) => m.name);
  for (const name of expectedNames) {
    if (!bundleNames.includes(name)) {
      problems.push(
        `migration ${name} is expected by the build-time manifest but is MISSING from the deployed bundle — the bundle is STALE`,
      );
    }
  }
  for (const name of bundleNames) {
    if (!expectedNames.includes(name)) {
      problems.push(
        `migration ${name} is in the deployed bundle but the build-time manifest does not expect it — the bundle and the manifest come from different builds`,
      );
    }
  }
  const bundleByName = new Map(MIGRATIONS.map((m) => [m.name, m.sql]));
  for (const expected of EXPECTED_MIGRATIONS) {
    const sql = bundleByName.get(expected.name);
    if (sql === undefined) continue; // already reported as missing above
    const actual = await sha256Hex(sql);
    if (actual !== expected.sha256) {
      problems.push(
        `migration ${expected.name} is in the bundle but its SQL does not match the build-time manifest (sha256 ${actual.slice(0, 12)}… != expected ${expected.sha256.slice(0, 12)}…) — the bundle was edited or comes from a different build`,
      );
    }
  }

  // --- bundle vs the database's applied record ---
  const recordedRows = await client.execute("SELECT name FROM kyva_migrations");
  const recorded = new Set(recordedRows.rows.map((r) => String(r.name)));
  for (const name of bundleNames) {
    if (!recorded.has(name)) {
      problems.push(`migration ${name} is in the bundle but was not recorded as applied`);
    }
  }
  for (const name of recorded) {
    if (!bundleNames.includes(name)) {
      problems.push(
        `the database has migration ${name} applied but the deployed bundle does not contain it — the bundle is OLDER than the database`,
      );
    }
  }

  if (problems.length > 0) {
    console.error("");
    console.error("================================================================");
    console.error("  KYVA MIGRATION GUARD — BUNDLE / MANIFEST / DATABASE MISMATCH");
    console.error("================================================================");
    for (const p of problems) console.error(`  - ${p}`);
    console.error("");
    console.error("  The deployed api/_migrations.ts does not cover every");
    console.error("  migration the build-time manifest expects. Reads that touch");
    console.error("  newer schema WILL fail and the marketplace can render empty");
    console.error("  even though the data exists.");
    console.error("  Fix: regenerate the bundle and the manifest together");
    console.error("  (bun run build:api-assets) and redeploy — the build now");
    console.error("  refuses to pass with a stale bundle.");
    console.error("================================================================");
    console.error("");
    return;
  }
  console.log(
    `kyva: migration guard OK — bundle matches the build-time manifest ` +
      `(${EXPECTED_MIGRATION_COUNT} migrations, names + sha256 verified, ` +
      `latest: ${expectedNames[expectedNames.length - 1] ?? "none"}) and the database is in sync.`,
  );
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

  // Converge the ACTUAL schema before anything reads it: the record
  // above can claim migrations the schema never received (a migration
  // file that grew after being recorded under the same name), and
  // only this pass looks at the schema itself.
  await repairSchemaDrift(client);

  // Second line of defense (see verifyMigrationCoverage above): prove
  // at every cold start that the bundle matches the independent
  // build-time manifest AND the database's applied record, loudly.
  await verifyMigrationCoverage(client);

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

/** Webhook endpoints (api/stripe-webhook.ts, api/paypal-webhook.ts)
 *  share the same boot (migrations + seed) as the actions endpoint:
 *  they reconcile provider events against the same database. */
export { getDatabase as getWebhookDatabase };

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
    // The one privileged contract KYVA declares: reading the Resend
    // configuration from the deployment's environment variables. On
    // Vercel the function process IS the host, so it is answered
    // directly here — the same values the Muse runtime's privileged
    // runner returns from server/src/privileged.ts.
    executePrivileged: async (contract: { name?: string }, args?: { dataBase64?: string; mimeType?: string }) => {
      if (contract?.name === "readResendEnv") {
        return {
          apiKey: process.env.RESEND_API_KEY ?? "",
          from: process.env.RESEND_FROM ?? "",
        };
      }
      if (contract?.name === "readInferenceEnv") {
        return {
          configured: Boolean(process.env.OPENAI_API_KEY ?? process.env.AI_API_KEY),
        };
      }
      if (contract?.name === "transcribeAudio") {
        // KYVA CONNECT voice-note transcription (opt-in per note,
        // participant-confirmed): same host contract the Muse
        // runtime answers from server/src/privileged.ts. The key
        // comes only from this function's environment; without one
        // the answer is fail-closed "not_configured".
        const apiKey = process.env.OPENAI_API_KEY ?? process.env.AI_API_KEY ?? "";
        if (!apiKey) return { ok: false, text: "", reason: "not_configured" };
        const extByMime: Record<string, string> = {
          "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a",
          "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav",
        };
        const mimeType = args?.mimeType ?? "";
        try {
          const bytes = Buffer.from(args?.dataBase64 ?? "", "base64");
          const form = new FormData();
          form.append("file", new Blob([bytes], { type: mimeType }), `voice.${extByMime[mimeType] ?? "webm"}`);
          form.append("model", "whisper-1");
          const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
            method: "POST",
            headers: { authorization: `Bearer ${apiKey}` },
            body: form,
            signal: AbortSignal.timeout(60_000),
          });
          if (!res.ok) return { ok: false, text: "", reason: "provider_error" };
          const out = (await res.json()) as { text?: unknown };
          const text = typeof out.text === "string" ? out.text.trim() : "";
          return text ? { ok: true, text, reason: "" } : { ok: false, text: "", reason: "empty_result" };
        } catch {
          return { ok: false, text: "", reason: "provider_error" };
        }
      }
      throw new Error(`Privileged contract is not available in the Vercel runtime: ${contract?.name ?? "unknown"}`);
    },
  };
  return ctx as unknown as Ctx;
}

export type DispatchResult = { status: number; body: Record<string, unknown> };

// ---------- session authentication + authorization ----------
// Security fix (2026-12-08 audit): before this change the client
// stored only a numeric user id in localStorage and every action
// trusted the id it was handed — anyone who guessed an admin's id
// could call admin actions. Now sign-in mints a random session token
// (server/src/actions.ts: issueSession), the client sends it as
// `Authorization: Bearer <token>`, and this adapter proves the caller
// owns the account BEFORE the handler runs:
//
//   - Public actions (sign-in, registration, recovery, public reads,
//     public forms) need no session.
//   - Every other action requires a live, unrevoked session whose user
//     id equals the caller field in the arguments (userId by default;
//     clientId / professionalId / senderId / reporterId where the
//     action names the caller differently). An id that names the OTHER
//     party (e.g. professionalId in createRecurringPlan, targetUserId
//     in superAdminSetAdminStatus) is NOT checked here — the handler
//     itself validates that relationship against its own tables.
//   - admin* actions additionally require accountType "admin";
//     superAdmin* actions require isSuperAdmin.
//   - A few read/AI actions accept an anonymous caller (id 0 or
//     absent); a nonzero id there still has to match the session.
//
// This enforcement lives in the Vercel adapter — the internet-facing
// production path. The in-Muse artifact runtime is additionally gated
// by Muse viewer authentication at the platform level.

type SessionUser = typeof schema.users.$inferSelect;

async function resolveSession(db: Db, token: string): Promise<SessionUser | null> {
  if (!token || token.length < 10 || token.length > 200) return null;
  const tokenHash = await sha256Hex(token);
  const rows = await db
    .select()
    .from(schema.sessions)
    .where(eq(schema.sessions.tokenHash, tokenHash))
    .limit(1);
  const s = rows[0];
  if (!s || s.revoked) return null;
  if (s.expiresAt.getTime() <= Date.now()) return null;
  const user = (
    await db.select().from(schema.users).where(eq(schema.users.id, s.userId)).limit(1)
  )[0];
  if (!user || user.status !== "active") return null;
  // Best-effort activity touch; a failure here must never block the call.
  try {
    await db
      .update(schema.sessions)
      .set({ lastUsedAt: new Date() })
      .where(eq(schema.sessions.id, s.id));
  } catch {
    // ignore
  }
  return user;
}

const PUBLIC_ACTIONS = new Set([
  "bootstrap",
  "register",
  "login",
  "adminAuthStatus",
  "adminActivate",
  "adminLogin",
  "superAdminAuthStatus",
  "superAdminActivate",
  "superAdminLogin",
  "requestPasswordReset",
  "verifyResetCode",
  "resetPassword",
  "passwordRecoveryStatus",
  "googleAuthStatus",
  "googleAuthStart",
  "googleAuthCallback",
  "searchProfessionals",
  "listRequests",
  "listContests",
  "getSiteContent",
  "getSkillTest",
  "recordStoryView",
  "seedShowcaseProfiles",
  "getPushConfig",
  "mpStatus",
  "paymentProviderStatus",
  "supportInfo",
  "getContactChallenge",
  "submitContactMessage",
  "submitBanAppeal",
  "submitSupport",
]);

// Actions that accept an anonymous caller (id 0 / absent); a nonzero
// id must still belong to the session user.
const OPTIONAL_CALLER_ACTIONS: Record<string, string> = {
  aiMatch: "userId",
  briefAssist: "userId",
  getProfessional: "viewerId",
  getRequest: "viewerId",
  // A contest detail is public like a request — but a caller id,
  // when given, must still match the session. Without this entry
  // the generic caller check 401s every call, because this action's
  // args carry no caller id at all.
  getContest: "viewerId",
  // The request's context files are part of the request view itself
  // (the public gallery in RequestDetail reads them through
  // getRequest), so listing them is anonymous-readable like the
  // request — but a caller id, when given, must still match the
  // session. Without this entry the generic caller check 401s every
  // call, because this action's args carry no caller id at all.
  listRequestAttachments: "viewerId",
  listSuccessStories: "viewerId",
  getSuccessStory: "viewerId",
};

// Actions whose caller field is not the default `userId`.
const CALLER_FIELD: Record<string, string> = {
  createRequest: "clientId",
  createContest: "clientId",
  payContestPrize: "userId",
  submitContestEntry: "professionalId",
  addContestComment: "userId",
  closeContestEntries: "userId",
  pickContestWinner: "userId",
  cancelContest: "userId",
  claimContestSettlementToWallet: "userId",
  myContests: "userId",
  hireService: "clientId",
  createBooking: "clientId",
  createRecurringPlan: "clientId",
  createReview: "clientId",
  createHourlyContract: "clientId",
  startConversation: "clientId",
  sendProposal: "professionalId",
  reportTarget: "reporterId",
  sendMessage: "senderId",
  sendChatImage: "senderId",
  sendChatDocument: "senderId",
  sendChatVoice: "senderId",
  sendChatOffer: "senderId",
  sendChatCharge: "senderId",
  sendChatLocation: "senderId",
};

function authFail(status: number, error: string): { ok: false; status: number; error: string } {
  return { ok: false, status, error };
}

// Actions a SUSPENDED user may still call with their restricted
// session (minted by login / googleAuthCallback when the account is
// suspended): see their status and file their one 30-day appeal.
// Every other action returns the suspended 401 below.
const SUSPENDED_ALLOWED_ACTIONS = new Set([
  "getSuspensionStatus",
  "submitAppeal",
  "getMyAppeal",
]);

const SUSPENDED_MSG =
  "Esta cuenta está suspendida. Contacta a soporte KYVA.";

// The session's user when the session itself is live (unrevoked,
// unexpired) but the account is suspended. resolveSession() returns
// null for these on purpose — this is the only path that tells the
// caller WHY instead of the generic "Inicia sesión para continuar."
async function resolveSuspendedSession(db: Db, token: string): Promise<SessionUser | null> {
  if (!token || token.length < 10 || token.length > 200) return null;
  const tokenHash = await sha256Hex(token);
  const rows = await db
    .select()
    .from(schema.sessions)
    .where(eq(schema.sessions.tokenHash, tokenHash))
    .limit(1);
  const s = rows[0];
  if (!s || s.revoked) return null;
  if (s.expiresAt.getTime() <= Date.now()) return null;
  const user = (
    await db.select().from(schema.users).where(eq(schema.users.id, s.userId)).limit(1)
  )[0];
  if (!user || user.status !== "suspended") return null;
  return user;
}

async function authorize(
  db: Db,
  actionName: string,
  args: Record<string, unknown>,
  sessionToken?: string,
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  if (PUBLIC_ACTIONS.has(actionName)) return { ok: true };
  const sessionUser = sessionToken ? await resolveSession(db, sessionToken) : null;
  // A live session on a suspended account: the user gets the specific
  // suspended message (never the generic sign-in one), and the three
  // appeal actions are allowed when the caller id matches the session.
  const suspendedUser = !sessionUser && sessionToken
    ? await resolveSuspendedSession(db, sessionToken)
    : null;
  if (suspendedUser) {
    if (SUSPENDED_ALLOWED_ACTIONS.has(actionName)) {
      const field = CALLER_FIELD[actionName] ?? "userId";
      const claimed = args[field];
      if (typeof claimed === "number" && claimed === suspendedUser.id) return { ok: true };
      return authFail(403, "La sesión no corresponde a esta cuenta.");
    }
    return authFail(401, SUSPENDED_MSG);
  }

  // Admin-only actions that do NOT start with "admin" (the appeals
  // queue + banned list): without this they would fall through to the
  // generic caller check and 401 for everyone, admin included.
  const ADMIN_ONLY_ACTIONS = new Set([
    "listAppeals",
    "getAppealDetail",
    "resolveAppeal",
    "listBannedIdentities",
  ]);
  if (actionName.startsWith("admin") || ADMIN_ONLY_ACTIONS.has(actionName)) {
    if (!sessionUser) return authFail(401, "Inicia sesión como administrador de KYVA para continuar.");
    if (sessionUser.accountType !== "admin") {
      return authFail(403, "Esta acción es solo para administradores de KYVA.");
    }
    if (typeof args.adminId === "number" && args.adminId !== sessionUser.id) {
      return authFail(403, "La sesión no corresponde a esta cuenta de administración.");
    }
    return { ok: true };
  }
  if (actionName.startsWith("superAdmin")) {
    if (!sessionUser) return authFail(401, "Inicia sesión como súper admin (CEO) de KYVA para continuar.");
    if (!sessionUser.isSuperAdmin) {
      return authFail(403, "Esta acción es solo para el súper admin (CEO) de KYVA.");
    }
    if (typeof args.superAdminId === "number" && args.superAdminId !== sessionUser.id) {
      return authFail(403, "La sesión no corresponde a esta cuenta de súper admin.");
    }
    return { ok: true };
  }

  const optionalField = OPTIONAL_CALLER_ACTIONS[actionName];
  if (optionalField) {
    const claimed = args[optionalField];
    if (typeof claimed !== "number" || claimed === 0) return { ok: true };
    if (!sessionUser) return authFail(401, "Inicia sesión para continuar.");
    if (sessionUser.id !== claimed) {
      return authFail(403, "La sesión no corresponde a esta cuenta.");
    }
    return { ok: true };
  }

  const field = CALLER_FIELD[actionName] ?? "userId";
  const claimed = args[field];
  if (typeof claimed !== "number" || claimed <= 0) {
    return authFail(401, "Inicia sesión para continuar.");
  }
  if (!sessionUser) return authFail(401, "Inicia sesión para continuar.");
  if (sessionUser.id !== claimed) {
    return authFail(403, "La sesión no corresponde a esta cuenta.");
  }
  if (actionName === "logout" && typeof args.sessionToken === "string" && args.sessionToken !== sessionToken) {
    return authFail(401, "La sesión presentada no coincide con la sesión a cerrar.");
  }
  return { ok: true };
}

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

export async function dispatchAction(
  actionName: string,
  rawArgs: unknown,
  opts?: { sessionToken?: string },
): Promise<DispatchResult> {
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
    // Session enforcement (see authorize above): the caller must prove
    // ownership of the account id in the arguments before the handler
    // runs. Public actions pass through untouched.
    const auth = await authorize(db, actionName, args as Record<string, unknown>, opts?.sessionToken);
    if (!auth.ok) {
      return { status: auth.status, body: { error: auth.error } };
    }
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
