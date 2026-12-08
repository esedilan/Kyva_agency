// Partial-seed trap simulation: builds a database that looks exactly
// like the broken production state — migrations applied and the 15
// categories present, but ZERO users/profiles — then a fresh process
// (run with mode=verify) must heal it through the normal first action
// call, with no manual seeding step.
import { createClient } from "@libsql/client";
import { MIGRATIONS } from "../api/_migrations.js";

const url = process.env.DATABASE_URL ?? "";
if (!url) throw new Error("DATABASE_URL is required");

const mode = process.argv[2] ?? "prepare";

if (mode === "prepare") {
  const client = createClient({ url });
  await client.execute(
    "CREATE TABLE IF NOT EXISTS kyva_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)",
  );
  for (const migration of MIGRATIONS) {
    const statements = migration.sql
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const statement of statements) await client.execute(statement);
    await client.execute({
      sql: "INSERT INTO kyva_migrations (name, applied_at) VALUES (?, ?)",
      args: [migration.name, Date.now()],
    });
  }
  // ONLY the categories — the exact partial state that used to brick
  // the catalog behind ensureSeed's early return.
  const cats: Array<[string, string]> = [
    ["Legal", "legal"], ["Salud y psicología", "salud-psicologia"], ["Diseño", "diseno"],
    ["Tecnología", "tecnologia"], ["Hogar y construcción", "hogar-construccion"],
    ["Oficios técnicos", "oficios"], ["Finanzas y contabilidad", "finanzas"],
    ["Marketing", "marketing"], ["Fotografía y video", "fotografia-video"],
    ["Educación", "educacion"], ["Eventos", "eventos"], ["Limpieza", "limpieza"],
    ["Transporte", "transporte"], ["Consultoría", "consultoria"], ["Belleza y bienestar", "belleza"],
  ];
  for (const [name, slug] of cats) {
    await client.execute({
      sql: "INSERT INTO categories (name, slug, blurb, icon) VALUES (?, ?, '', 'briefcase')",
      args: [name, slug],
    });
  }
  const users = await client.execute("SELECT COUNT(*) AS n FROM users");
  const profiles = await client.execute("SELECT COUNT(*) AS n FROM profiles");
  console.log(`prepared partial DB: users=${users.rows[0]?.n} profiles=${profiles.rows[0]?.n} categories=${cats.length}`);
  process.exit(0);
}

// mode=verify: go through the production adapter, exactly like a
// Vercel cold instance serving its first request.
const { dispatchAction } = await import("../api/_lib/runtime.js");
const boot = await dispatchAction("bootstrap", {});
console.log("bootstrap status:", boot.status);
if (boot.status !== 200) {
  console.log("body:", JSON.stringify(boot.body).slice(0, 1500));
  process.exit(1);
}
const data = boot.body.data as { counts: Record<string, number>; categories: unknown[] };
console.log("counts after heal:", JSON.stringify(data.counts), "categories:", data.categories.length);
for (const q of ["Denisse", "Araceli", "Néstor"]) {
  const r = await dispatchAction("searchProfessionals", { query: q });
  const names = ((r.body.data as { professionals?: Array<{ ownerName?: string }> })?.professionals ?? []).map((p) => p.ownerName);
  console.log(`search "${q}": status=${r.status} -> ${names.join(" | ")}`);
}
const all = await dispatchAction("searchProfessionals", { query: "" });
console.log("total professionals:", ((all.body.data as { professionals?: unknown[] })?.professionals ?? []).length);
