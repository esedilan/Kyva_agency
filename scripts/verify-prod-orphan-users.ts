// Production-state simulation #2 — the state the first simulation did
// NOT cover, and the one that matches the live symptoms after the
// migration-bundle fix was deployed (deployments Ready, bundle 16/16,
// marketplace still at 0 professionals):
//
//   - ALL 16 migrations applied AND recorded in kyva_migrations
//     (schema complete — the bundle fix really is live).
//   - The 15 categories are seeded.
//   - The seed's ACCOUNTS all exist (demo accounts, KYVA ADMIN, the 8
//     starter-catalog professionals, the 3 showcase professionals and
//     the 3 catalog clients) — created by an earlier seed run that
//     died midway (serverless timeout against the remote database)
//     after inserting users but before their profiles.
//   - ZERO profiles exist. The old seed keyed every catalog/showcase
//     section on "does the USER exist" and skipped the whole entry —
//     profile included — so this state never healed.
//   - Real user rows exist (a registered client with their own open
//     request) and must survive untouched, never duplicated.
//
// mode=prepare builds that state; mode=verify runs the normal first
// action call and asserts: bootstrap/search return the 12 catalog
// professionals (demo + 8 starter + 3 showcase), the 5 starter
// requests plus the real one are listed, the real user's data is
// untouched, and a second run creates no duplicates.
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

const LOCKED = "locked$admin-setup-required";
const CATALOG_EMAILS = [
  "demo.cliente@kyva.agency",
  "demo.pro@kyva.agency",
  "admin@kyva.agency",
  "mariana.robles@catalogo.kyva.agency",
  "jorge.cardenas@catalogo.kyva.agency",
  "lucia.ferrer@catalogo.kyva.agency",
  "andres.molina@catalogo.kyva.agency",
  "valeria.sosa@catalogo.kyva.agency",
  "rodrigo.paz@catalogo.kyva.agency",
  "camila.duarte@catalogo.kyva.agency",
  "fernanda.ibarra@catalogo.kyva.agency",
  "denisse.figueroa@catalogo.kyva.agency",
  "araceli.martinez@catalogo.kyva.agency",
  "nestor.duran@catalogo.kyva.agency",
  "paola.mendieta@catalogo.kyva.agency",
  "hector.luna@catalogo.kyva.agency",
  "sofia.navarro@catalogo.kyva.agency",
];

if (mode === "prepare") {
  const client = createClient({ url });
  await client.execute("CREATE TABLE IF NOT EXISTS kyva_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)");
  // All 16 migrations: applied AND recorded, exactly as the fixed
  // bundle leaves a healthy database.
  for (const name of files) {
    for (const s of stmts(sqlOf(name))) {
      try { await client.execute(s); } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        if (!/already exists|duplicate column/i.test(m)) throw e;
      }
    }
    await client.execute({ sql: "INSERT INTO kyva_migrations (name, applied_at) VALUES (?, ?)", args: [name, Date.now()] });
  }
  const now = Date.now();
  // The 15 categories, as the first seed run left them.
  const cats: Array<[string, string]> = [
    ["Legal", "legal"], ["Salud y psicología", "salud-psicologia"], ["Diseño", "diseno"],
    ["Tecnología", "tecnologia"], ["Hogar y construcción", "hogar-construccion"],
    ["Oficios técnicos", "oficios"], ["Finanzas y contabilidad", "finanzas"],
    ["Marketing", "marketing"], ["Fotografía y video", "fotografia-video"],
    ["Educación", "educacion"], ["Eventos", "eventos"], ["Limpieza", "limpieza"],
    ["Transporte", "transporte"], ["Consultoría", "consultoria"], ["Belleza y bienestar", "belleza"],
  ];
  for (const [name, slug] of cats) {
    await client.execute({ sql: "INSERT INTO categories (name, slug) VALUES (?, ?)", args: [name, slug] });
  }
  // Every seed account exists — the interrupted run got this far —
  // but it died before writing a single profile.
  const NAMES: Record<string, string> = {
    "demo.cliente@kyva.agency": "Dilan Martínez",
    "demo.pro@kyva.agency": "Dilan Martínez",
    "admin@kyva.agency": "Dilan",
    "mariana.robles@catalogo.kyva.agency": "Mariana Robles",
    "jorge.cardenas@catalogo.kyva.agency": "Jorge Cárdenas",
    "lucia.ferrer@catalogo.kyva.agency": "Lucía Ferrer",
    "andres.molina@catalogo.kyva.agency": "Andrés Molina",
    "valeria.sosa@catalogo.kyva.agency": "Valeria Sosa",
    "rodrigo.paz@catalogo.kyva.agency": "Rodrigo Paz",
    "camila.duarte@catalogo.kyva.agency": "Camila Duarte",
    "fernanda.ibarra@catalogo.kyva.agency": "Fernanda Ibarra",
    "denisse.figueroa@catalogo.kyva.agency": "Denisse Figueroa Díaz",
    "araceli.martinez@catalogo.kyva.agency": "Araceli Martínez",
    "nestor.duran@catalogo.kyva.agency": "Néstor Dilan Durán Martínez",
    "paola.mendieta@catalogo.kyva.agency": "Paola Mendieta",
    "hector.luna@catalogo.kyva.agency": "Héctor Luna",
    "sofia.navarro@catalogo.kyva.agency": "Sofía Navarro",
  };
  for (const email of CATALOG_EMAILS) {
    const isAdmin = email === "admin@kyva.agency";
    const type = isAdmin ? "admin" : email.includes("cliente") || email.includes("mendieta") || email.includes("luna") || email.includes("navarro") ? "client" : "professional";
    await client.execute({
      sql: "INSERT INTO users (name, email, username, password_hash, account_type, location, email_verified, phone_verified, must_change_password, created_at) VALUES (?, ?, ?, ?, ?, 'Ciudad de México', 1, 1, ?, ?)",
      args: [NAMES[email] ?? email, email, isAdmin ? "dilan.admin" : "", LOCKED, type, isAdmin ? 1 : 0, now],
    });
  }
  // One REAL user with their own open request — untouchable data.
  const r = await client.execute({
    sql: "INSERT INTO users (name, email, password_hash, account_type, location, email_verified, phone_verified, created_at) VALUES ('Usuario Real Prueba', 'usuario.real@example.com', 'v3$realhash', 'client', 'Ciudad de México', 1, 0, ?) RETURNING id",
    args: [now],
  });
  await client.execute({
    sql: "INSERT INTO requests (client_id, title, category, description, budget, location, status, created_at) VALUES (?, 'Solicitud real que no debe tocarse', 'Legal', 'Datos reales del usuario.', 1500, 'Ciudad de México', 'open', ?)",
    args: [Number(r.rows[0]!.id), now],
  });
  const profCount = await client.execute("SELECT COUNT(*) AS n FROM profiles");
  console.log(`prepared orphan-users DB: 16 migrations recorded, 15 categories, ${CATALOG_EMAILS.length} seed accounts, profiles=${Number(profCount.rows[0]!.n)} (must be 0), 1 real user + 1 real request`);
  process.exit(0);
}

// mode=verify
const { dispatchAction } = await import("../api/_lib/runtime.js");
let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};

const boot = await dispatchAction("bootstrap", {});
check("bootstrap status 200", boot.status === 200, boot.status !== 200 ? JSON.stringify(boot.body).slice(0, 800) : "");
const data = boot.body.data as { counts: Record<string, number>; categories: unknown[] };
console.log("counts:", JSON.stringify(data.counts), "categories:", data.categories.length);
check("12 professionals after heal", data.counts.professionals === 12, `got ${data.counts.professionals}`);
check("15 categories", data.counts.categories === 15, `got ${data.counts.categories}`);

const all = await dispatchAction("searchProfessionals", { query: "" });
const pros = (all.body.data as { professionals?: Array<{ ownerName?: string }> })?.professionals ?? [];
console.log("search total:", pros.length, "| names:", pros.map((x) => x.ownerName).join(" | "));
check("search returns 12", pros.length === 12, `got ${pros.length}`);
for (const name of ["Denisse Figueroa Díaz", "Araceli Martínez", "Néstor Dilan Durán Martínez", "Mariana Robles"]) {
  check(`exactly one "${name}"`, pros.filter((x) => x.ownerName === name).length === 1);
}
const denisse = await dispatchAction("searchProfessionals", { query: "Denisse" });
const dList = (denisse.body.data as { professionals?: unknown[] })?.professionals ?? [];
check('search "Denisse" finds her profile', dList.length >= 1, `got ${dList.length}`);

const reqs = await dispatchAction("listRequests", {});
const list = (reqs.body.data as { requests?: Array<{ title?: string }> })?.requests ?? [];
console.log("open requests:", list.length);
check("5 starter requests + 1 real = 6 open", list.length === 6, `got ${list.length}`);
check("real user request untouched", list.some((x) => x.title === "Solicitud real que no debe tocarse"));

const match = await dispatchAction("aiMatch", {
  text: "Necesito un abogado especializado en contratos mercantiles en Ciudad de México, con experiencia en empresas y un presupuesto de $3,500",
  lang: "es",
  userId: 0,
});
check("aiMatch status 200", match.status === 200, match.status !== 200 ? JSON.stringify(match.body).slice(0, 500) : `matches=${((match.body.data as { matches?: unknown[] })?.matches ?? []).length}`);

// Second bootstrap: healing must be idempotent — no duplicates.
const boot2 = await dispatchAction("bootstrap", {});
const counts2 = (boot2.body.data as { counts: Record<string, number> }).counts;
console.log("second bootstrap counts:", JSON.stringify(counts2));
check("no duplicates on re-run", counts2.professionals === 12 && counts2.requests === 6, JSON.stringify(counts2));

console.log(failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
