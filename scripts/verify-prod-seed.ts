// Clean-room reproduction of the Vercel production path:
// fresh libSQL database -> first action call must apply migrations,
// seed the full catalog and make the three showcase profiles findable.
import { dispatchAction } from "../api/_lib/runtime";

const boot = await dispatchAction("bootstrap", {});
console.log("bootstrap status:", boot.status);
if (boot.status !== 200) {
  console.log("bootstrap body:", JSON.stringify(boot.body).slice(0, 2000));
  process.exit(1);
}
const data = boot.body.data as {
  categories: unknown[];
  featured: Array<{ name?: string }>;
  counts: Record<string, number>;
};
console.log("categories:", data.categories.length);
console.log("counts:", JSON.stringify(data.counts));
console.log("featured names:", data.featured.map((f) => (f as unknown as { ownerName?: string }).ownerName).join(" | "));

for (const q of ["Denisse", "Araceli", "Néstor", ""]) {
  const res = await dispatchAction("searchProfessionals", { query: q });
  console.log(`search "${q}" status:`, res.status);
  if (res.status !== 200) {
    console.log("  body:", JSON.stringify(res.body).slice(0, 1000));
    continue;
  }
  const d = res.body.data as { professionals?: Array<{ ownerName?: string }>; total?: number; results?: unknown[] };
  const list = d.professionals ?? [];
  console.log(`  total=${d.total} returned=${list.length} names=${list.map((p) => p.ownerName).join(" | ")}`);
}

// Second bootstrap: must NOT duplicate rows.
const boot2 = await dispatchAction("bootstrap", {});
const data2 = boot2.body.data as { counts: Record<string, number> };
console.log("second bootstrap counts:", JSON.stringify(data2.counts));
