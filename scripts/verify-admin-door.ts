// Clean-room check of the /admin door on a fresh database:
// status -> one-time activation with the owner's code -> admin login.
// The activation code itself is NEVER written in this file (only its
// SHA-256 hash lives in the database seed, migration 0012): pass it
// via KYVA_TEST_ACTIVATION_CODE when running the check.
import { dispatchAction } from "../api/_lib/runtime.js";

const activationCode = process.env.KYVA_TEST_ACTIVATION_CODE ?? "";
if (!activationCode) {
  console.log("KYVA_TEST_ACTIVATION_CODE is not set; skipping the activation check.");
  process.exit(0);
}

const status = await dispatchAction("adminAuthStatus", {});
console.log("adminAuthStatus:", status.status, JSON.stringify(status.body.data));

const act = await dispatchAction("adminActivate", {
  code: activationCode,
  newPassword: "Prueba-Limpia-2026!KyvA",
});
console.log("adminActivate:", act.status, act.status === 200 ? "admin user returned" : JSON.stringify(act.body).slice(0, 300));

const again = await dispatchAction("adminActivate", {
  code: activationCode,
  newPassword: "Prueba-Limpia-2026!KyvA",
});
console.log("adminActivate (second use, must fail):", again.status, JSON.stringify(again.body).slice(0, 200));

const login = await dispatchAction("adminLogin", {
  username: "dilan.admin",
  password: "Prueba-Limpia-2026!KyvA",
});
console.log("adminLogin:", login.status, login.status === 200 ? "signed in as admin" : JSON.stringify(login.body).slice(0, 300));
