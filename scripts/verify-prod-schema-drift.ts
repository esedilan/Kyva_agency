// Production-state simulation #3 — hypothesis (c): the migration
// RECORD claims everything is applied while the real schema is not.
//
//   - Migrations 0001–0015 applied AND recorded.
//   - Migration 0016 is RECORDED in kyva_migrations but its statements
//     were never applied (as happens when a migration file grows after
//     an earlier, shorter version of it was already recorded under the
//     same name — the applier keys on names, so it never runs again).
//   - The bundle/manifest/record guard sees three sources that all
//     agree with each other — and the real schema still lacks
//     users.referral_code, profiles.is_pro, services.tiers, the
//     skill_tests table, etc., so every full select throws, the seed
//     dies at its first user lookup, and the marketplace renders
//     honest empty states over a healthy-looking database.
//
// mode=prepare builds that state (with the catalog fully seeded, as
// production had it when it last worked); mode=verify asserts the
// boot-time schema-drift repair converges the real schema, the seed
// completes, and bootstrap/search/AI MATCH answer with the catalog.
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
  // 0001–0015: applied AND recorded.
  for (const name of files.slice(0, 15)) {
    for (const s of stmts(sqlOf(name))) await client.execute(s);
    await client.execute({ sql: "INSERT INTO kyva_migrations (name, applied_at) VALUES (?, ?)", args: [name, Date.now()] });
  }
  // 0016: RECORDED ONLY — its statements never ran.
  await client.execute({ sql: "INSERT INTO kyva_migrations (name, applied_at) VALUES (?, ?)", args: [files[15]!, Date.now()] });
  const cols = await client.execute("SELECT COUNT(*) AS n FROM pragma_table_info('users') WHERE name = 'referral_code'");
  console.log(`prepared schema-drift DB: 16 recorded, users.referral_code present=${Number(cols.rows[0]!.n)} (must be 0)`);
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
if (boot.status === 200) {
  const data = boot.body.data as { counts: Record<string, number> };
  console.log("counts:", JSON.stringify(data.counts));
  check("12 professionals after schema repair + seed", data.counts.professionals === 12, `got ${data.counts.professionals}`);
}
const all = await dispatchAction("searchProfessionals", { query: "" });
const pros = (all.body.data as { professionals?: Array<{ ownerName?: string }> })?.professionals ?? [];
check("search returns 12", pros.length === 12, `got ${pros.length}: ${pros.map((x) => x.ownerName).join(" | ")}`);
const match = await dispatchAction("aiMatch", {
  text: "Necesito un abogado especializado en contratos mercantiles en Ciudad de México, con experiencia en empresas y un presupuesto de $3,500",
  lang: "es",
  userId: 0,
});
check("aiMatch status 200", match.status === 200, match.status !== 200 ? JSON.stringify(match.body).slice(0, 500) : "");

console.log(failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
