// KYVA PAY — proveedores de pago reales en MODO DE PRUEBAS (fase 3).
//
// Este módulo es la única puerta de salida hacia Stripe y PayPal. Todo
// lo demás (actions.ts) trabaja solo con el ledger de KYVA (payments /
// payouts / withdrawals) y llama aquí para lo externo. Reglas:
//
//   * NUNCA hay llaves en el código. Todo se lee de entorno
//     (STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY,
//     STRIPE_WEBHOOK_SECRET, KYVA_PAY_MODE, PAYPAL_CLIENT_ID,
//     PAYPAL_CLIENT_SECRET, PAYPAL_MODE) y el default es `test`.
//   * En modo test NO se mueve dinero real: sin llaves configuradas,
//     las funciones devuelven objetos SIMULADOS con ids `*_test_*`
//     marcados `simulated: true`, y el ledger sigue siendo la fuente
//     de verdad. Con llaves de PRUEBA de Stripe (sk_test_/pk_test_)
//     las llamadas son reales contra la API de pruebas de Stripe.
//   * KYVA nunca ve ni guarda números de tarjeta ni de cuenta
//     bancaria: la tarjeta la captura el Payment Element de Stripe
//     en el navegador; el banco lo captura Stripe en su onboarding
//     Express; PayPal solo recibe el email del proveedor.
//   * El reparto es siempre 95/5 SOBRE LA BASE (sin IVA, migración
//     0046): el cliente paga base x 1.16, la comisión es el 5% de la
//     base y el neto del proveedor es el 95% de la base. Un retiro
//     es siempre sobre la base: el IVA nunca se retira ni se paga
//     a nadie, es pasivo de impuestos (SAT).
//   * Los webhooks son RECONCILIACIÓN, no el camino de liquidación:
//     la liquidación del ledger la hace la acción que verifica el
//     PaymentIntent en Stripe (confirmStripePayment) o la aprobación
//     de Admin; el webhook solo marca transferencias / cuentas con
//     lo que Stripe ya confirmó, con idempotencia por evento
//     (tabla webhook_events).

export type PayMode = "test" | "live";

export interface PaymentConfig {
  mode: PayMode;
  /** true solo cuando mode=live Y hay llave live: el cobro real exige activación expresa del dueño. */
  liveCharges: boolean;
  stripeSecretKey: string;
  stripePublishableKey: string;
  stripeWebhookSecret: string;
  stripeConfigured: boolean;
  paypalClientId: string;
  paypalClientSecret: string;
  paypalMode: "sandbox" | "live";
  paypalConfigured: boolean;
}

export function getPaymentConfig(
  env: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
): PaymentConfig {
  const mode: PayMode = env.KYVA_PAY_MODE === "live" ? "live" : "test";
  const stripeSecretKey = env.STRIPE_SECRET_KEY ?? "";
  const stripePublishableKey = env.STRIPE_PUBLISHABLE_KEY ?? "";
  const stripeWebhookSecret = env.STRIPE_WEBHOOK_SECRET ?? "";
  const paypalMode: "sandbox" | "live" = env.PAYPAL_MODE === "live" ? "live" : "sandbox";
  const paypalClientId = env.PAYPAL_CLIENT_ID ?? "";
  const paypalClientSecret = env.PAYPAL_CLIENT_SECRET ?? "";
  // "Configurado" = hay llave con el prefijo del modo activo. Una
  // llave live en modo test (o viceversa) NO cuenta: Stripe la
  // rechazaría y el error sería confuso en el smoke check.
  const stripeConfigured =
    mode === "live"
      ? stripeSecretKey.startsWith("sk_live_") && stripePublishableKey.startsWith("pk_live_")
      : stripeSecretKey.startsWith("sk_test_") && stripePublishableKey.startsWith("pk_test_");
  const paypalConfigured = paypalClientId.length > 0 && paypalClientSecret.length > 0;
  return {
    mode,
    liveCharges: mode === "live" && stripeConfigured,
    stripeSecretKey,
    stripePublishableKey,
    stripeWebhookSecret,
    stripeConfigured,
    paypalClientId,
    paypalClientSecret,
    paypalMode,
    paypalConfigured,
  };
}

/** MXN -> centavos de Stripe/PayPal (enteros, sin decimales). */
export function toCents(mxn: number): number {
  return Math.round(mxn * 100);
}

/** Comisión KYVA (5% de la base, sin IVA) en centavos. */
export function commissionCents(baseMxn: number): number {
  return Math.round(baseMxn * 0.05 * 100);
}

/** Parámetros de un cobro como destination charge de Stripe Connect.
 *  `totalMxn` es lo que paga el cliente (base + IVA); la comisión
 *  (application_fee_amount) y la transferencia al proveedor se
 *  calculan sobre la BASE. Sin cuenta conectada del proveedor no hay
 *  destination ni fee: el cobro queda en la plataforma y la
 *  liquidación sigue registrada en el ledger hasta que se vincule.
 */
export function buildDestinationCharge(args: {
  totalMxn: number;
  baseMxn: number;
  stripeAccountId?: string;
  contractId: number;
  clientId: number;
  professionalId: number;
  reference: string;
}): {
  amount: number;
  currency: "mxn";
  application_fee_amount?: number;
  transfer_data?: { destination: string };
  metadata: Record<string, string>;
  description: string;
} {
  const out: ReturnType<typeof buildDestinationCharge> = {
    amount: toCents(args.totalMxn),
    currency: "mxn",
    metadata: {
      kyva_contract_id: String(args.contractId),
      kyva_client_id: String(args.clientId),
      kyva_professional_id: String(args.professionalId),
      kyva_reference: args.reference,
      kyva_base_mxn: String(args.baseMxn),
    },
    description: `KYVA contrato #${args.contractId} (${args.reference})`,
  };
  if (args.stripeAccountId) {
    out.transfer_data = { destination: args.stripeAccountId };
    out.application_fee_amount = commissionCents(args.baseMxn);
  }
  return out;
}

// ---------- Stripe (SDK, lazy: solo se importa con llave) ----------

export type StripeClientLike = {
  accounts: {
    create: (p: Record<string, unknown>) => Promise<{ id: string }>;
  };
  accountLinks: {
    create: (p: Record<string, unknown>) => Promise<{ url: string }>;
  };
  paymentIntents: {
    create: (p: Record<string, unknown>) => Promise<{ id: string; client_secret?: string | null; status?: string }>;
    retrieve: (id: string) => Promise<{ id: string; status: string; amount: number; metadata?: Record<string, string> }>;
  };
  transfers: {
    create: (p: Record<string, unknown>) => Promise<{ id: string }>;
  };
  refunds: {
    create: (p: Record<string, unknown>) => Promise<{ id: string; status?: string }>;
  };
};

/** Cliente Stripe real (SDK) o null cuando no hay llave de pruebas:
 *  el llamador debe usar el camino simulado en ese caso. */
export async function getStripeClient(
  config: PaymentConfig = getPaymentConfig(),
): Promise<StripeClientLike | null> {
  if (!config.stripeConfigured) return null;
  const mod = await import("stripe");
  const StripeCtor = (mod as unknown as { default: new (key: string, opts?: Record<string, unknown>) => StripeClientLike }).default;
  return new StripeCtor(config.stripeSecretKey, { apiVersion: "2025-08-27.basil" }) as StripeClientLike;
}

function testId(prefix: string): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return `${prefix}_test_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export async function createExpressAccount(
  stripe: StripeClientLike | null,
  args: { email: string; country?: string },
): Promise<{ accountId: string; simulated: boolean }> {
  if (!stripe) return { accountId: testId("acct"), simulated: true };
  const acct = await stripe.accounts.create({ type: "express", country: args.country ?? "MX", email: args.email, capabilities: { card_payments: { requested: true }, transfers: { requested: true } } });
  return { accountId: acct.id, simulated: false };
}

export async function createOnboardingLink(
  stripe: StripeClientLike | null,
  args: { accountId: string; refreshUrl: string; returnUrl: string },
): Promise<{ url: string; simulated: boolean }> {
  if (!stripe) return { url: "", simulated: true };
  const link = await stripe.accountLinks.create({
    account: args.accountId,
    refresh_url: args.refreshUrl,
    return_url: args.returnUrl,
    type: "account_onboarding",
  });
  return { url: link.url, simulated: false };
}

export async function createDestinationPaymentIntent(
  stripe: StripeClientLike | null,
  charge: ReturnType<typeof buildDestinationCharge>,
): Promise<{ paymentIntentId: string; clientSecret: string | null; simulated: boolean }> {
  if (!stripe) {
    return { paymentIntentId: testId("pi"), clientSecret: null, simulated: true };
  }
  const pi = await stripe.paymentIntents.create({
    ...charge,
    payment_method_types: ["card"],
    setup_future_usage: undefined,
  } as Record<string, unknown>);
  return { paymentIntentId: pi.id, clientSecret: pi.client_secret ?? null, simulated: false };
}

export async function createStripeTransfer(
  stripe: StripeClientLike | null,
  args: { amountMxn: number; destination: string; description: string; reference: string },
): Promise<{ transferId: string; simulated: boolean }> {
  if (!stripe) return { transferId: testId("tr"), simulated: true };
  const tr = await stripe.transfers.create({
    amount: toCents(args.amountMxn),
    currency: "mxn",
    destination: args.destination,
    description: args.description,
    metadata: { kyva_reference: args.reference },
  });
  return { transferId: tr.id, simulated: false };
}

export async function createStripeRefund(
  stripe: StripeClientLike | null,
  args: { paymentIntentId: string; amountMxn: number },
): Promise<{ refundId: string; simulated: boolean }> {
  if (!stripe) return { refundId: testId("re"), simulated: true };
  const r = await stripe.refunds.create({
    payment_intent: args.paymentIntentId,
    amount: toCents(args.amountMxn),
  });
  return { refundId: r.id, simulated: false };
}

// ---------- Verificación de firma del webhook de Stripe ----------
// Stripe firma `t=<unix>.<payload>` con HMAC-SHA256 y la llave del
// webhook (whsec_*). Se verifica a mano con WebCrypto para no
// depender del SDK en el endpoint y poder probarla con un secreto
// generado en el sandbox. Tolerancia de 5 minutos contra replay.

export async function verifyStripeSignature(
  rawBody: string | Uint8Array,
  signatureHeader: string,
  secret: string,
): Promise<boolean> {
  if (!secret || !signatureHeader) return false;
  const payload = typeof rawBody === "string" ? rawBody : new TextDecoder().decode(rawBody);
  const parts = Object.fromEntries(
    signatureHeader.split(",").map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i), p.slice(i + 1)];
    }),
  );
  const t = parts["t"];
  const v1 = (parts["v1"] ?? "").split(" ").filter(Boolean);
  if (!t || v1.length === 0) return false;
  const ts = Number(t);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${payload}`));
  const expected = Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
  return v1.some((v) => v.length === expected.length && timingSafeEqualHex(v, expected));
}

function timingSafeEqualHex(a: string, b: string): boolean {
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Firma un payload como lo haría Stripe (solo para las pruebas del sandbox). */
export async function signStripeTestPayload(
  rawBody: string,
  secret: string,
  timestamp = Math.floor(Date.now() / 1000),
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${rawBody}`));
  const hex = Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
  return `t=${timestamp},v1=${hex}`;
}

// ---------- PayPal Sandbox (REST directo, sin SDK) ----------

export function paypalApiBase(mode: "sandbox" | "live"): string {
  return mode === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";
}

export async function getPayPalAccessToken(
  fetchImpl: typeof fetch,
  config: PaymentConfig,
): Promise<string> {
  const res = await fetchImpl(`${paypalApiBase(config.paypalMode)}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${btoa(`${config.paypalClientId}:${config.paypalClientSecret}`)}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!res.ok) throw new Error(`PayPal no entregó token de acceso (HTTP ${res.status}). Revisa PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET en Vercel.`);
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new Error("PayPal no entregó token de acceso.");
  return data.access_token;
}

/** Retiro vía PayPal Payouts API al email PayPal del proveedor.
 *  El monto es BASE (sin IVA) en MXN. Devuelve el batch id de PayPal,
 *  que es lo que el webhook/IPN confirma después (SUCCESS/FAILED). */
export async function createPayPalPayout(
  fetchImpl: typeof fetch,
  config: PaymentConfig,
  args: { recipientEmail: string; amountMxn: number; batchId: string; note: string },
): Promise<{ batchId: string; paypalBatchId: string; simulated: boolean }> {
  if (!config.paypalConfigured) {
    // Sin credenciales sandbox: retiro simulado, marcado como tal en
    // el ledger. Nunca se presenta como enviado a PayPal.
    return { batchId: args.batchId, paypalBatchId: testId("paypal_batch"), simulated: true };
  }
  const token = await getPayPalAccessToken(fetchImpl, config);
  const res = await fetchImpl(`${paypalApiBase(config.paypalMode)}/v1/payments/payouts`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      sender_batch_header: {
        sender_batch_id: args.batchId,
        email_subject: "KYVA: tu retiro llegó",
        email_message: args.note,
      },
      items: [
        {
          recipient_type: "EMAIL",
          amount: { value: args.amountMxn.toFixed(2), currency: "MXN" },
          receiver: args.recipientEmail,
          note: args.note,
          sender_item_id: args.batchId,
        },
      ],
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    batch_header?: { payout_batch_id?: string; batch_status?: string };
    name?: string;
    message?: string;
  };
  if (!res.ok || !data.batch_header?.payout_batch_id) {
    throw new Error(`PayPal rechazó el retiro: ${data.message ?? data.name ?? `HTTP ${res.status}`}.`);
  }
  return { batchId: args.batchId, paypalBatchId: data.batch_header.payout_batch_id, simulated: false };
}

// ---------- Retiros wallet -> banco (máquina de estados) ----------

export const WITHDRAWAL_STATUSES = [
  "requested",
  "approved",
  "processing",
  "paid",
  "failed",
  "rejected",
  "cancelled",
] as const;
export type WithdrawalStatus = (typeof WITHDRAWAL_STATUSES)[number];

/** Transiciones permitidas. `failed` vuelve a `requested` solo
 *  re-acreditando primero (lo hace la acción, nunca el estado solo). */
export const WITHDRAWAL_TRANSITIONS: Record<WithdrawalStatus, WithdrawalStatus[]> = {
  requested: ["approved", "rejected", "cancelled"],
  approved: ["processing", "failed"],
  processing: ["paid", "failed"],
  paid: [],
  failed: [],
  rejected: [],
  cancelled: [],
};

export function canTransitionWithdrawal(from: WithdrawalStatus, to: WithdrawalStatus): boolean {
  return (WITHDRAWAL_TRANSITIONS[from] ?? []).includes(to);
}

/** El retiro es sobre la BASE: lo que el usuario pide retirar es
 *  dinero ya acreditado en su wallet (neto de depósitos, liquidaciones
 *  garantizadas o recompensas). No lleva IVA encima ni se descuenta
 *  IVA: el IVA de cada cobro ya quedó registrado aparte como pasivo. */
export function validateWithdrawalAmount(amountMxn: number, balanceMxn: number): string | null {
  if (!Number.isInteger(amountMxn)) return "El monto del retiro debe ser en pesos enteros.";
  if (amountMxn < 100) return "El retiro mínimo es de $100 MXN.";
  if (amountMxn > 100000) return "El retiro máximo por solicitud es de $100,000 MXN.";
  if (amountMxn > balanceMxn) return `No tienes saldo suficiente: tu wallet tiene $${balanceMxn.toLocaleString("es-MX")} MXN.`;
  return null;
}
