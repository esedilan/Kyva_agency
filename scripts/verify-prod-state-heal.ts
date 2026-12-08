// Production-state simulation for the empty-marketplace incident:
// builds a database in the EXACT state production was left in —
// migrations 0001–0014 applied and recorded, the catalog data already
// seeded by the previous deployment, one REAL user registered, and
// migration 0015 HALF-applied (its first table created by a boot that
// died before recording it). A fresh process (mode=verify) must then,
// through the normal first action call: finish 0015 tolerantly, apply
// 0016, keep every pre-existing row, restore nothing that is already
// there (no duplicates) and answer bootstrap / search / AI MATCH.
import { createClient } from "@libsql/client";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const url = process.env.DATABASE_URL ?? "";
if (!url) throw new Error("DATABASE_URL is required");
const root = join(import.meta.dir, "..");
const mode = process.argv[2] ?? "prepare";

const files = readdirSync(join(root, "drizzle")).filter((f) => f.endsWith(".sql")).sort();
const sqlOf = (name: string) => readFileSync(join(root, "drizzle", name), "utf8");
const stmts = (sql: string) => sql.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);

if (mode === "prepare") {
  const client = createClient({ url });
  await client.execute("CREATE TABLE IF NOT EXISTS kyva_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)");
  // Migrations 0001–0014: applied AND recorded (the last state in
  // which production worked, plus 0014 from the tour/chat round).
  for (const name of files.slice(0, 14)) {
    for (const s of stmts(sqlOf(name))) await client.execute(s);
    await client.execute({ sql: "INSERT INTO kyva_migrations (name, applied_at) VALUES (?, ?)", args: [name, Date.now()] });
  }
  // 0015 half-applied: first statement ran, boot died, never recorded.
  const first0015 = stmts(sqlOf(files[14]!))[0]!;
  await client.execute(first0015);
  // Pre-existing catalog professional (Mariana Robles) exactly as the
  // previous deployment seeded her — must survive, never duplicate.
  const now = Date.now();
  const u = await client.execute({
    sql: "INSERT INTO users (name, email, password_hash, account_type, location, email_verified, phone_verified, created_at) VALUES ('Mariana Robles', 'mariana.robles@catalogo.kyva.agency', 'locked$admin-setup-required', 'professional', 'Benito Juárez, Ciudad de México', 1, 1, ?) RETURNING id",
    args: [now],
  });
  const uid = Number(u.rows[0]!.id);
  const p = await client.execute({
    sql: "INSERT INTO profiles (user_id, business_name, headline, category, specialties, bio, location, modality, price_from, years_experience, available_today, identity_verified, credentials_reviewed, created_at) VALUES (?, 'Robles & Asociados', 'Abogada familiar y de arrendamiento', 'Legal', 'Derecho familiar, Arrendamiento, Contratos', 'Abogada litigante.', 'Benito Juárez, Ciudad de México', 'ambos', 800, 9, 1, 1, 1, ?) RETURNING id",
    args: [uid, now],
  });
  await client.execute({
    sql: "INSERT INTO services (profile_id, title, description, price, delivery_time, created_at) VALUES (?, 'Consulta legal de valoración', 'Revisión de tu caso.', 800, '24 h', ?)",
    args: [Number(p.rows[0]!.id), now],
  });
  // One REAL user with their own open request — untouchable data.
  const r = await client.execute({
    sql: "INSERT INTO users (name, email, password_hash, account_type, location, email_verified, phone_verified, created_at) VALUES ('Usuario Real Prueba', 'usuario.real@example.com', 'v3$realhash', 'client', 'Ciudad de México', 1, 0, ?) RETURNING id",
    args: [now],
  });
  await client.execute({
    sql: "INSERT INTO requests (client_id, title, category, description, budget, location, status, created_at) VALUES (?, 'Solicitud real que no debe tocarse', 'Legal', 'Datos reales del usuario.', 1500, 'Ciudad de México', 'open', ?)",
    args: [Number(r.rows[0]!.id), now],
  });
  console.log("prepared production-state DB: migrations 0001-0014 recorded, 0015 half-applied, Mariana + 1 real user + 1 real request present");
  process.exit(0);
}

// mode=verify
const { dispatchAction } = await import("../api/_lib/runtime.js");
const boot = await dispatchAction("bootstrap", {});
console.log("bootstrap status:", boot.status);
if (boot.status !== 200) { console.log("body:", JSON.stringify(boot.body).slice(0, 1500)); process.exit(1); }
const data = boot.body.data as { counts: Record<string, number>; categories: unknown[] };
console.log("counts:", JSON.stringify(data.counts), "categories:", data.categories.length);

const all = await dispatchAction("searchProfessionals", { query: "" });
const pros = (all.body.data as { professionals?: Array<{ ownerName?: string }> })?.professionals ?? [];
console.log("total professionals:", pros.length);
console.log("names:", pros.map((x) => x.ownerName).join(" | "));
const mariana = pros.filter((x) => x.ownerName === "Mariana Robles").length;
console.log("Mariana Robles rows (must be 1):", mariana);

const reqs = await dispatchAction("listRequests", {});
const list = (reqs.body.data as { requests?: Array<{ title?: string }> })?.requests ?? [];
console.log("open requests:", list.length, "| real user request present:", list.some((x) => x.title === "Solicitud real que no debe tocarse"));

const match = await dispatchAction("aiMatch", {
  text: "Necesito un abogado especializado en contratos mercantiles en Ciudad de México, con experiencia en empresas y un presupuesto de $3,500",
  lang: "es",
  userId: 0,
});
console.log("aiMatch status:", match.status);
if (match.status !== 200) console.log("aiMatch body:", JSON.stringify(match.body).slice(0, 800));
else {
  const m = match.body.data as { matches?: unknown[]; parsed?: unknown };
  console.log("aiMatch matches:", (m.matches ?? []).length, "parsed:", JSON.stringify(m.parsed));
}

// Second boot in-process is warm; re-dispatch bootstrap to confirm stability.
const boot2 = await dispatchAction("bootstrap", {});
console.log("second bootstrap counts:", JSON.stringify((boot2.body.data as { counts: Record<string, number> }).counts));
