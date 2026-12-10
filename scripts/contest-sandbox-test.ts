// KYVA CONCURSOS (fase 4) — batería de sandbox contra una BD temporal.
// Corre con: DATABASE_URL=file:/tmp/kyva-contests-sandbox.db bun scripts/contest-sandbox-test.ts
// desde ~/workspace/kyva-agency-source/kyva-agency (NO toca la BD real ni
// ningún dato de prueba existente: la BD es un archivo temporal nuevo).
import { createClient } from "@libsql/client";
import { dispatchAction } from "../api/_lib/runtime.js";

const DB_URL = process.env.DATABASE_URL ?? "";
if (!DB_URL) throw new Error("DATABASE_URL is required");

let pass = 0;
let fail = 0;
const results: string[] = [];
function check(name: string, cond: boolean, detail = "") {
  if (cond) { pass++; results.push(`PASS ${name}${detail ? ` — ${detail}` : ""}`); }
  else { fail++; results.push(`FAIL ${name}${detail ? ` — ${detail}` : ""}`); }
}
const tokens = new Map<number, string>();
async function call<T = any>(action: string, args: Record<string, unknown>, userId = 0): Promise<T> {
  const r = await dispatchAction(action, args, userId ? { sessionToken: tokens.get(userId) } : undefined);
  if (r.status !== 200) throw new Error(`${action} -> HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 400)}`);
  return r.body.data as T;
}
async function callErr(action: string, args: Record<string, unknown>, userId = 0): Promise<string> {
  const r = await dispatchAction(action, args, userId ? { sessionToken: tokens.get(userId) } : undefined);
  if (r.status === 200) throw new Error(`${action} unexpectedly succeeded: ${JSON.stringify(r.body).slice(0, 300)}`);
  const body = r.body as any;
  return String(body?.error ?? body?.message ?? JSON.stringify(body).slice(0, 300));
}

const sql = createClient({ url: DB_URL });
const q = async (s: string, a: any[] = []) => (await sql.execute({ sql: s, args: a })).rows;
const one = async (s: string, a: any[] = []) => (await q(s, a))[0] as any;

const PW = "Sandbox2026!Contest";
const deadline = (days: number) => new Date(Date.now() + days * 864e5).toISOString();

// 0. Bootstrap (siembra catálogo + admin bloqueado, como en producción).
const boot = await call("bootstrap", {});
check("bootstrap siembra catálogo", Array.isArray((boot as any).categories) && (boot as any).categories.length >= 15, `categorías=${(boot as any).categories.length}`);

// 1. Cuentas: cliente + 3 profesionales + 1 sin membresía + 1 admin de sandbox.
async function reg(name: string, email: string, type: string) {
  const r = await call("register", { name, email, password: PW, accountType: type, phone: "", location: "Ciudad de México" });
  tokens.set((r as any).user.id, (r as any).sessionToken);
  return (r as any).user.id as number;
}
const clientId = await reg("Cliente Concurso Sandbox", "cliente.concurso.sandbox@kyva.test", "client");
const proA = await reg("Pro A Sandbox", "proa.concurso.sandbox@kyva.test", "professional");
const proB = await reg("Pro B Sandbox", "prob.concurso.sandbox@kyva.test", "professional");
const proC = await reg("Pro C Sandbox", "proc.concurso.sandbox@kyva.test", "professional");
const proNoPlan = await reg("Pro Sin Plan Sandbox", "prosinplan.concurso.sandbox@kyva.test", "professional");
const adminId = await reg("Admin Sandbox Concursos", "admin.concurso.sandbox@kyva.test", "client");
await sql.execute({ sql: "UPDATE users SET account_type='admin' WHERE id=?", args: [adminId] });
check("cuentas sandbox creadas", clientId > 0 && proA > 0 && adminId > 0, `cliente=${clientId} proA=${proA} admin=${adminId}`);

// 2. Membresías profesionales (tarjeta en pruebas).
for (const p of [proA, proB, proC]) {
  const s = await call("subscribe", { userId: p, plan: "professional", method: "card" }, p);
  check(`membresía PROFESSIONAL pro ${p}`, (s as any).subscription?.status === "active");
}

// 3. Moderación: concurso con contenido bloqueado se rechaza.
const blockedErr = await callErr("createContest", {
  clientId, title: "Necesito vendo cocaina para mi fiesta urgente", category: "Diseño",
  description: "Descripción larga suficiente para pasar la validación mínima del concurso de prueba.",
  rules: "Reglas claras del concurso de prueba para validar la moderación automática.",
  prizeMxn: 5000, deadlineAt: deadline(7),
}, clientId);
check("moderación bloquea concurso ilegal", /bloqueado/i.test(blockedErr), blockedErr.slice(0, 120));

// 4. Crear concurso (sin llave de IA la moderación fail-closed lo deja in_review).
const created = await call("createContest", {
  clientId, title: "Diseño de logo para cafetería de barrio",
  category: "Diseño", specialty: "Logotipos",
  description: "Necesito un logo moderno y cálido para mi cafetería de barrio, con taza de café y tipografía amable.",
  rules: "Entregar logo en PNG y SVG, con versión en blanco y negro. El ganador cede los derechos de uso al cliente.",
  prizeMxn: 5000, deadlineAt: deadline(7),
}, clientId);
const contestId = (created as any).id as number;
check("concurso creado en revisión (fail-closed sin IA)", (created as any).status === "in_review" && (created as any).moderationStatus === "flagged", `id=${contestId} total=${(created as any).totalMxn} iva=${(created as any).ivaMxn}`);
check("total premio $5,000 + IVA = $5,800", (created as any).totalMxn === 5800 && (created as any).ivaMxn === 800);

// 5. No se puede pagar el premio mientras está en revisión.
const payBlocked = await callErr("payContestPrize", { contestId, userId: clientId }, clientId);
check("pago bloqueado en revisión", /revisión/i.test(payBlocked), payBlocked.slice(0, 100));

// 6. Admin aprueba -> draft; paga premio (tarjeta simulada, sin Stripe).
await call("adminModerateContest", { adminId, contestId, decision: "approved" }, adminId);
const afterApprove = await call("getContest", { contestId, viewerId: clientId }, clientId);
check("admin aprueba concurso -> draft", (afterApprove as any).contest.status === "draft");
const paid = await call("payContestPrize", { contestId, userId: clientId }, clientId);
check("premio pagado: total $5,800", (paid as any).totalMxn === 5800 && (paid as any).baseMxn === 5000 && (paid as any).ivaMxn === 800, `ref=${(paid as any).reference}`);
check("reparto 95/5: ganador $4,750 / KYVA $250", (paid as any).winnerNetMxn === 4750 && (paid as any).commissionMxn === 250);
const payRow = await one("SELECT status, kind, amount, base_mxn, iva_mxn FROM payments WHERE contest_id=?", [contestId]);
check("pago kind=contest confirmed_test en escrow", payRow.status === "confirmed_test" && payRow.kind === "contest" && payRow.amount === 5800);
const cRow = await one("SELECT status, escrow_status FROM contests WHERE id=?", [contestId]);
check("concurso open + escrow held", cRow.status === "open" && cRow.escrow_status === "held");
// Doble pago rechazado.
const dupPay = await callErr("payContestPrize", { contestId, userId: clientId }, clientId);
check("doble pago del premio rechazado", /ya no está esperando|ya fue/i.test(dupPay), dupPay.slice(0, 100));

// 7. Tablero público lo muestra; sin membresía no se puede participar.
const board = await call("listContests", { category: "", query: "", status: "" });
check("tablero público muestra el concurso", (board as any).contests.some((c: any) => c.id === contestId));
const noPlanErr = await callErr("submitContestEntry", { professionalId: proNoPlan, contestId, title: "Mi propuesta de logo", description: "Descripción de mi propuesta de logo para la cafetería de barrio." }, proNoPlan);
check("sin membresía no participa", /KYVA PROFESSIONAL/i.test(noPlanErr), noPlanErr.slice(0, 100));
// Entrada con contenido bloqueado se rechaza.
const entryBlocked = await callErr("submitContestEntry", { professionalId: proA, contestId, title: "Venta de drogas logo", description: "Descripción de mi propuesta de logo para la cafetería de barrio." }, proA);
check("moderación bloquea entrada ilegal", /bloqueado/i.test(entryBlocked), entryBlocked.slice(0, 100));

// 8. Tres participaciones de proA (límite 3) + una de proB; la 4ª de proA falla.
const entryIds: number[] = [];
for (let i = 1; i <= 3; i++) {
  const e = await call("submitContestEntry", { professionalId: proA, contestId, title: `Propuesta de logo ${i} de Pro A`, description: `Mi propuesta número ${i}: logo cálido con taza de café y tipografía amable para la cafetería.` }, proA);
  entryIds.push((e as any).id);
}
const entryB = await call("submitContestEntry", { professionalId: proB, contestId, title: "Propuesta minimalista de Pro B", description: "Logo minimalista en una sola tinta, taza estilizada y nombre de la cafetería en letras claras." }, proB);
const fourthErr = await callErr("submitContestEntry", { professionalId: proA, contestId, title: "Cuarta propuesta de Pro A", description: "Descripción de la cuarta propuesta de logo para la cafetería de barrio." }, proA);
check("límite 3 entradas por profesional", /máximo de 3/i.test(fourthErr), fourthErr.slice(0, 100));
check("4 entradas registradas", entryIds.length === 3 && (entryB as any).id > 0);

// 9b. Sin llave de IA, las entradas también quedan flagged (fail-closed):
// KYVA ADMIN las aprueba para que el cliente las vea y pueda elegir.
const flagged = await one("SELECT COUNT(*) AS n FROM contest_entries WHERE contest_id=? AND status='flagged'", [contestId]);
check("entradas en revisión por fail-closed sin IA", flagged.n === 4, `flagged=${flagged.n}`);
const flaggedRows = await q("SELECT id FROM contest_entries WHERE contest_id=? AND status='flagged'", [contestId]);
for (const r of flaggedRows as any[]) {
  await call("adminModerateContestEntry", { adminId, entryId: r.id, decision: "approved" }, adminId);
}
const approvedN = await one("SELECT COUNT(*) AS n FROM contest_entries WHERE contest_id=? AND status='submitted'", [contestId]);
check("admin aprueba las 4 entradas", approvedN.n === 4);

// 9. Cliente pide revisión en una entrada; el autor responde.
const comment = await call("addContestComment", { userId: clientId, contestId, entryId: entryIds[0], kind: "revision_request", body: "Me gusta, ¿puedes probar una versión con la taza más grande?" }, clientId);
const reply = await call("addContestComment", { userId: proA, contestId, entryId: entryIds[0], kind: "comment", body: "Claro, subo la versión con la taza más grande hoy mismo." }, proA);
check("revisión pedida y respondida", (comment as any).id > 0 && (reply as any).id > 0);
const noComment = await callErr("addContestComment", { userId: proC, contestId, entryId: entryIds[0], kind: "comment", body: "Yo no debería poder comentar aquí." }, proC);
check("terceros no comentan entradas ajenas", /Solo el cliente/i.test(noComment), noComment.slice(0, 100));

// 10. Reporte de moderación sobre el concurso (targetType nuevo).
const rep = await call("reportTarget", { reporterId: proC, targetType: "contest", targetId: contestId, reason: "El concurso pide algo que parece engañoso, por favor revísenlo." }, proC);
check("reporte sobre concurso aceptado", (rep as any).id > 0);

// 11. Cierre anticipado -> judging; elegir ganadora (entrada de proB).
await call("closeContestEntries", { userId: clientId, contestId }, clientId);
const lateEntry = await callErr("submitContestEntry", { professionalId: proC, contestId, title: "Llego tarde con mi logo", description: "Descripción de mi propuesta tardía de logo para la cafetería de barrio." }, proC);
check("en judging ya no entran participaciones", /ya no acepta/i.test(lateEntry), lateEntry.slice(0, 100));
const picked = await call("pickContestWinner", { userId: clientId, contestId, entryId: (entryB as any).id }, clientId);
check("ganadora elegida: liquidación $4,750 / $250", (picked as any).netMxn === 4750 && (picked as any).commissionMxn === 250, `folio=${(picked as any).reference}`);
const sRow = await one("SELECT status, net_mxn, commission_mxn, gross_mxn FROM contest_settlements WHERE contest_id=?", [contestId]);
check("liquidación guaranteed 95% del premio", sRow.status === "guaranteed" && sRow.net_mxn === 4750 && sRow.commission_mxn === 250 && sRow.gross_mxn === 5000);
const cRow2 = await one("SELECT status, escrow_status, winner_id FROM contests WHERE id=?", [contestId]);
check("concurso awarded + escrow released", cRow2.status === "awarded" && cRow2.escrow_status === "released" && cRow2.winner_id === proB);
const eRow = await one("SELECT status FROM contest_entries WHERE id=?", [(entryB as any).id]);
const others = await q("SELECT status FROM contest_entries WHERE contest_id=? AND id!=?", [contestId, (entryB as any).id]);
check("entrada ganadora marcada winner, resto not_selected", eRow.status === "winner" && others.every((r: any) => r.status === "not_selected"));
const pickAgain = await callErr("pickContestWinner", { userId: clientId, contestId, entryId: entryIds[0] }, clientId);
check("no se puede elegir segunda ganadora", /ya tiene ganadora|ya se cerró/i.test(pickAgain), pickAgain.slice(0, 100));

// 12. Disputa resuelta por admin: re-asignar ganadora a proA ANTES de
// que nadie reclame (liquidación vieja revertida, nueva guaranteed).
const dispute = await call("adminResolveContestDispute", { adminId, contestId, resolution: "La entrada ganadora usaba una imagen con derechos de otro autor; se reasigna el premio.", decision: "award_entry", entryId: entryIds[0] }, adminId);
check("admin re-asigna ganadora en disputa", (dispute as any).ok === true);
const sRows = await q("SELECT status, professional_id, net_mxn FROM contest_settlements WHERE contest_id=? ORDER BY id", [contestId]);
check("liquidación vieja reversed + nueva guaranteed a proA", sRows.length === 2 && sRows[0].status === "reversed" && sRows[1].status === "guaranteed" && sRows[1].professional_id === proA && sRows[1].net_mxn === 4750, JSON.stringify(sRows));
const cRow3 = await one("SELECT winner_id FROM contests WHERE id=?", [contestId]);
check("ganador actualizado a proA", cRow3.winner_id === proA);

// 13. Ganador (proA) reclama a wallet (una sola vez); ya reclamado,
// ni reembolso ni reasignación pueden mover ese dinero.
const claim1 = await call("claimContestSettlementToWallet", { userId: proA }, proA);
check("reclamo a wallet $4,750", (claim1 as any).claimedMxn === 4750 && (claim1 as any).claimedCount === 1 && (claim1 as any).balance === 4750);
const claim2 = await call("claimContestSettlementToWallet", { userId: proA }, proA);
check("segundo reclamo no paga dos veces", (claim2 as any).claimedMxn === 0 && (claim2 as any).balance === 4750);
const walletRow = await one("SELECT wallet_balance_mxn FROM users WHERE id=?", [proA]);
check("saldo wallet ganador $4,750", walletRow.wallet_balance_mxn === 4750);
const reawardAfterClaim = await callErr("adminResolveContestDispute", { adminId, contestId, resolution: "Intento de reasignar tras el reclamo.", decision: "award_entry", entryId: entryIds[1] }, adminId);
check("reasignar tras reclamo a wallet se niega", /ya reclamó/i.test(reawardAfterClaim), reawardAfterClaim.slice(0, 120));
const refundAfterClaim = await callErr("adminResolveContestDispute", { adminId, contestId, resolution: "Intento de reembolsar tras el reclamo.", decision: "refund" }, adminId);
check("reembolsar tras reclamo a wallet se niega", /ya reclamó/i.test(refundAfterClaim), refundAfterClaim.slice(0, 120));

// 14. Segundo concurso: cancelación del cliente -> reembolso 100%.
const created2 = await call("createContest", {
  clientId, title: "Nombre y eslogan para taller mecánico",
  category: "Marketing", specialty: "Branding",
  description: "Necesito nombre y eslogan para mi taller mecánico de barrio, algo fácil de recordar.",
  rules: "Entregar 3 opciones de nombre con eslogan y justificación breve de cada una.",
  prizeMxn: 2000, deadlineAt: deadline(5),
}, clientId);
const contest2 = (created2 as any).id as number;
await call("adminModerateContest", { adminId, contestId: contest2, decision: "approved" }, adminId);
await call("payContestPrize", { contestId: contest2, userId: clientId }, clientId);
const paid2 = await one("SELECT amount FROM payments WHERE contest_id=?", [contest2]);
check("segundo concurso pagado: $2,000 + IVA = $2,320", paid2.amount === 2320);
await call("submitContestEntry", { professionalId: proC, contestId: contest2, title: "Taller El Rayo", description: "Nombre Taller El Rayo con eslogan rápido y confiable para tu taller mecánico de barrio." }, proC);
await call("cancelContest", { userId: clientId, contestId: contest2, reason: "Ya no necesito el concurso, cerré el taller." }, clientId);
const c2 = await one("SELECT status, escrow_status FROM contests WHERE id=?", [contest2]);
const p2 = await one("SELECT status FROM payments WHERE contest_id=?", [contest2]);
check("cancelación reembolsa: concurso cancelled + escrow refunded + pago refunded_test", c2.status === "cancelled" && c2.escrow_status === "refunded" && p2.status === "refunded_test");
const s2 = await q("SELECT * FROM contest_settlements WHERE contest_id=?", [contest2]);
check("sin liquidación en concurso cancelado", s2.length === 0);

// 15. Tercer concurso: cierre perezoso por fecha límite (deadline manipulada a pasado).
const created3 = await call("createContest", {
  clientId, title: "Flyer para evento vecinal",
  category: "Diseño", specialty: "Flyers",
  description: "Flyer alegre para el evento vecinal de fin de año, con fecha, lugar y actividades.",
  rules: "Entregar flyer en JPG y PDF, tamaño carta y para WhatsApp.",
  prizeMxn: 1000, deadlineAt: deadline(3),
}, clientId);
const contest3 = (created3 as any).id as number;
await call("adminModerateContest", { adminId, contestId: contest3, decision: "approved" }, adminId);
await call("payContestPrize", { contestId: contest3, userId: clientId }, clientId);
await sql.execute({ sql: "UPDATE contests SET deadline_at=? WHERE id=?", args: [Date.now() - 1000, contest3] });
const boardAfter = await call("listContests", { category: "", query: "", status: "" });
const c3 = (boardAfter as any).contests.find((c: any) => c.id === contest3);
check("fecha límite pasada -> judging (cierre perezoso)", c3?.status === "judging", `status=${c3?.status}`);
// Sin entradas válidas: admin cancela -> reembolso.
await call("adminCancelContest", { adminId, contestId: contest3, reason: "Sin participaciones válidas antes de la fecha límite." }, adminId);
const c3r = await one("SELECT status, escrow_status FROM contests WHERE id=?", [contest3]);
const p3 = await one("SELECT status FROM payments WHERE contest_id=?", [contest3]);
check("admin cancela sin ganador -> reembolso completo", c3r.status === "cancelled" && c3r.escrow_status === "refunded" && p3.status === "refunded_test");

// 16. Admin overview: métricas y escrow.
const ov = await call("adminContestOverview", { adminId }, adminId);
const m = (ov as any).metrics;
check("admin overview: 3 concursos, 1 awarded, 2 cancelados", m.total === 3 && m.awarded === 1 && m.cancelled === 2, JSON.stringify(m));
check("admin overview: escrow retenido 0 (todo liberado o reembolsado)", m.escrowHeldMxn === 0 && m.escrowHeldCount === 0);
check("admin overview: pagado $4,750, reembolsado $3,480", m.paidOutMxn === 4750 && m.refundedMxn === 2320 + 1160, `paidOut=${m.paidOutMxn} refunded=${m.refundedMxn}`);
check("admin overview: 1 reporte de concurso visible", (ov as any).reports.length === 1 && (ov as any).reports[0].targetType === "contest");

// 17. No-admin no entra al panel.
const ovErr = await callErr("adminContestOverview", { adminId: clientId }, clientId);
check("panel admin rechaza a no-admin", /administradores de KYVA/i.test(ovErr), ovErr.slice(0, 100));

// 18. MyContests: cliente ve 3 suyos; proB ve 1 en el que participó.
const mine = await call("myContests", { userId: clientId }, clientId);
check("mis concursos del cliente: 3", (mine as any).mine.length === 3);
const enteredB = await call("myContests", { userId: proB }, proB);
check("concursos en los que participó proB: 1", (enteredB as any).entered.length === 1);

// 19. Auditoría admin: acciones de concursos registradas.
const audit = await q("SELECT action FROM admin_audit_log WHERE target_type IN ('contest','contest_entry') ORDER BY id");
check("auditoría admin registra concursos", audit.length >= 4, audit.map((r: any) => r.action).join(","));

console.log(results.join("\n"));
console.log(`\nTOTAL: ${pass} pass, ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
