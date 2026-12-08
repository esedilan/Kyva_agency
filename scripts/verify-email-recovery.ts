// Clean-room verification of the email-first password recovery flow
// (Resend) on a throwaway database:
//   status (unconfigured) -> admin saves the Resend key in the panel ->
//   register a test account -> request a code (the outgoing email is
//   captured by a fetch stub for api.resend.com; NO real email is sent
//   and NO real key is used) -> anti-enumeration -> wrong code rejected
//   without consuming -> correct code verifies -> weak password
//   rejected without consuming -> strong password resets -> code reuse
//   rejected -> old password dead, new password signs in -> simulated
//   Resend failure falls back to the KYVA ADMIN manual queue -> manual
//   code verifies -> clearing the panel reports unconfigured again ->
//   RESEND_API_KEY env var takes precedence.
//
// The test key is read from KYVA_TEST_RESEND_KEY (any "re_…" string);
// it is never written to this file or to any repository file.
import { Database } from "bun:sqlite";

const DB_PATH = "/tmp/kyva-email-recovery-test.db";
process.env.DATABASE_URL = `file:${DB_PATH}`;
delete process.env.RESEND_API_KEY;

const testKey = process.env.KYVA_TEST_RESEND_KEY ?? "";
if (!testKey.startsWith("re_")) {
  console.log("KYVA_TEST_RESEND_KEY is not set to a re_… test value; skipping.");
  process.exit(0);
}

type SentMail = { from: string; to: string[]; subject: string; text: string };
const sent: SentMail[] = [];
let resendFails = false;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
  const url = typeof input === "string" ? input : (input as { url?: string })?.url ?? "";
  if (url.startsWith("https://api.resend.com/")) {
    if (resendFails) {
      return new Response(JSON.stringify({ name: "simulated_failure" }), { status: 500 });
    }
    sent.push(JSON.parse(String(init?.body ?? "{}")) as SentMail);
    return new Response(JSON.stringify({ id: "test-email-id" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  return realFetch(input as string, init as RequestInit);
}) as typeof fetch;

const { dispatchAction } = await import("../api/_lib/runtime.js");

let failures = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? ` — ${extra}` : ""}`);
  if (!cond) failures++;
}
async function call(action: string, args: Record<string, unknown>) {
  return dispatchAction(action, args);
}
const ok = (r: { status: number }) => r.status === 200;

// --- boot + admin id -------------------------------------------------
const boot = await call("bootstrap", {});
check("bootstrap", ok(boot), `status ${boot.status}`);
const sqlite = new Database(DB_PATH, { readonly: true });
const adminRow = sqlite.query("SELECT id FROM users WHERE account_type = 'admin' LIMIT 1").get() as { id: number } | null;
check("seeded admin account found", !!adminRow);
const adminId = adminRow?.id ?? -1;

// --- unconfigured honesty --------------------------------------------
const st0 = await call("passwordRecoveryStatus", {});
check("status: email NOT configured before any key", ok(st0) && (st0.body.data as { emailConfigured: boolean }).emailConfigured === false);

// --- admin panel: save key, read state (key never returned) ----------
const setCfg = await call("adminSetEmailConfig", { adminId, apiKey: testKey, fromEmail: "" });
check("adminSetEmailConfig saves the panel key", ok(setCfg), `status ${setCfg.status} ${JSON.stringify(setCfg.body).slice(0, 200)}`);
const getCfg = await call("adminGetEmailConfig", { adminId });
const cfgData = getCfg.body.data as { configured: boolean; source: string; keySet: boolean };
check("adminGetEmailConfig: configured via panel", ok(getCfg) && cfgData.configured && cfgData.source === "panel" && cfgData.keySet);
check("adminGetEmailConfig never returns the key", !JSON.stringify(getCfg.body).includes(testKey));
const st1 = await call("passwordRecoveryStatus", {});
check("status: email configured after panel save", ok(st1) && (st1.body.data as { emailConfigured: boolean }).emailConfigured === true);

// --- test account A ----------------------------------------------------
const emailA = "prueba.correo@kyva.test";
const regA = await call("register", {
  name: "Prueba Correo",
  email: emailA,
  password: "Inicial-Segura-2026!",
  accountType: "client",
});
check("register test account A", ok(regA), `status ${regA.status} ${JSON.stringify(regA.body).slice(0, 200)}`);

// --- step 1: request -> code emailed ----------------------------------
const reqA = await call("requestPasswordReset", { email: emailA });
check("requestPasswordReset answers ok", ok(reqA));
check("exactly one email was sent", sent.length === 1, `sent=${sent.length}`);
const mail = sent[0];
check("email addressed to the account's registered address", !!mail && mail.to.includes(emailA), mail ? mail.to.join(",") : "none");
const codeMatch = mail?.text.match(/\b(\d{6})\b/);
const code = codeMatch?.[1] ?? "";
check("email carries a 6-digit code", code.length === 6);
check("email states the 30-minute expiry", !!mail && /30 minutos/.test(mail.text));

// --- anti-enumeration ---------------------------------------------------
const reqGhost = await call("requestPasswordReset", { email: "nadie@kyva.test" });
check("unknown email gets the identical ok answer", ok(reqGhost));
check("no email is sent for an unknown account", sent.length === 1);

// --- step 2: wrong code rejected WITHOUT consuming ----------------------
const wrongCode = code === "000000" ? "111111" : "000000";
const verifyWrong = await call("verifyResetCode", { email: emailA, code: wrongCode });
check("wrong code is rejected", !ok(verifyWrong), `status ${verifyWrong.status}`);
const verifyOk = await call("verifyResetCode", { email: emailA, code });
check("correct code still verifies after a wrong attempt (not consumed)", ok(verifyOk), `status ${verifyOk.status} ${JSON.stringify(verifyOk.body).slice(0, 200)}`);

// --- step 3: weak password rejected WITHOUT consuming -------------------
const weak = await call("resetPassword", { email: emailA, code, newPassword: "debil1234" });
check("weak password is rejected", !ok(weak), `status ${weak.status} ${JSON.stringify(weak.body).slice(0, 200)}`);
const verifyStill = await call("verifyResetCode", { email: emailA, code });
check("code survives the weak-password rejection", ok(verifyStill));

// --- step 3: strong password resets -------------------------------------
const strong = await call("resetPassword", { email: emailA, code, newPassword: "Nueva-Clave-2026!" });
check("strong password resets the account password", ok(strong), `status ${strong.status} ${JSON.stringify(strong.body).slice(0, 200)}`);

// --- code reuse rejected --------------------------------------------------
const reuseVerify = await call("verifyResetCode", { email: emailA, code });
check("reused code rejected at verify", !ok(reuseVerify));
const reuseReset = await call("resetPassword", { email: emailA, code, newPassword: "Otra-Clave-2026!" });
check("reused code rejected at reset", !ok(reuseReset));

// --- old session credentials: old password dead, new one works ----------
const loginOld = await call("login", { email: emailA, password: "Inicial-Segura-2026!" });
check("old password no longer signs in", !ok(loginOld));
const loginNew = await call("login", { email: emailA, password: "Nueva-Clave-2026!" });
check("new password signs in", ok(loginNew));

// --- send failure -> manual KYVA ADMIN queue fallback ---------------------
const emailB = "prueba.respaldo@kyva.test";
const regB = await call("register", {
  name: "Prueba Respaldo",
  email: emailB,
  password: "Inicial-Segura-2026!",
  accountType: "client",
});
check("register test account B", ok(regB));
resendFails = true;
const reqB = await call("requestPasswordReset", { email: emailB });
resendFails = false;
check("request still answers ok when Resend fails", ok(reqB));
check("no email captured for the failed send", sent.length === 1);
const queue = await call("adminListPasswordResets", { adminId });
const queueRows = (queue.body.data as { resets: Array<{ email: string; status: string; id: number }> }).resets;
const rowB = queueRows.find((r) => r.email === emailB);
check("failed send leaves the request pending in the admin queue", !!rowB && rowB.status === "pending", rowB ? rowB.status : "missing");
const issued = await call("adminIssueResetCode", { adminId, resetId: rowB?.id ?? -1 });
const manualCode = (issued.body.data as { code?: string })?.code ?? "";
check("admin can still issue a code by hand (backup)", ok(issued) && /^\d{6}$/.test(manualCode));
const verifyManual = await call("verifyResetCode", { email: emailB, code: manualCode });
check("manually issued code verifies", ok(verifyManual));

// --- clearing the panel -> honest unconfigured state ----------------------
const cleared = await call("adminSetEmailConfig", { adminId, apiKey: "", fromEmail: "" });
check("adminSetEmailConfig clears with empty fields", ok(cleared));
const st2 = await call("passwordRecoveryStatus", {});
check("status: NOT configured after clearing", ok(st2) && (st2.body.data as { emailConfigured: boolean }).emailConfigured === false);

// --- env var precedence -----------------------------------------------------
process.env.RESEND_API_KEY = testKey;
const st3 = await call("passwordRecoveryStatus", {});
check("status: configured from RESEND_API_KEY env var", ok(st3) && (st3.body.data as { emailConfigured: boolean }).emailConfigured === true);
const getCfgEnv = await call("adminGetEmailConfig", { adminId });
check("adminGetEmailConfig reports source=env", ok(getCfgEnv) && (getCfgEnv.body.data as { source: string }).source === "env");
delete process.env.RESEND_API_KEY;

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
