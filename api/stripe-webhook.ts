// KYVA AGENCY — Vercel serverless function: el webhook de Stripe.
//
// Stripe llama aquí con cada evento (payment_intent.succeeded,
// account.updated, payout.paid/failed). La firma se verifica con
// STRIPE_WEBHOOK_SECRET (whsec_...) ANTES de leer el cuerpo como
// JSON: sin firma válida no se procesa nada. Cada evento se registra
// en webhook_events por su id externo: un reintento de Stripe nunca
// aplica el mismo efecto dos veces.
//
// El webhook es RECONCILIACIÓN, no el camino de liquidación: la
// liquidación del ledger la hace el cliente con payContract (que
// verifica el PaymentIntent en Stripe antes de liquidar). Aquí solo
// se concilia lo que Stripe ya confirmó:
//   * account.updated -> payouts_enabled / onboarding completado.
//   * payout.paid / payout.failed -> el retiro (withdrawals) pasa a
//     pagado, o a fallido re-acreditando la wallet completa.
//   * payment_intent.succeeded -> se anota; si aún no hay pago en el
//     ledger es que el cliente todavía no confirmó en la app.

import type { IncomingMessage, ServerResponse } from "node:http";
import { and, eq, sql } from "drizzle-orm";
import { getWebhookDatabase } from "./_lib/runtime.js";
import * as schema from "../server/src/schema.js";
import {
  canTransitionWithdrawal,
  getPaymentConfig,
  verifyStripeSignature,
  type WithdrawalStatus,
} from "../server/src/payment-providers.js";

export const config = { maxDuration: 30 };

function sendJson(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
}

async function readRawBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
}

type StripeEvent = {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
};

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const cfg = getPaymentConfig();
  if (!cfg.stripeWebhookSecret) {
    sendJson(res, 400, { error: "Stripe webhook no configurado: falta STRIPE_WEBHOOK_SECRET en Vercel." });
    return;
  }
  const raw = await readRawBody(req);
  const signature = req.headers["stripe-signature"];
  const ok = await verifyStripeSignature(raw, typeof signature === "string" ? signature : "", cfg.stripeWebhookSecret);
  if (!ok) {
    sendJson(res, 400, { error: "Firma del webhook inválida." });
    return;
  }
  let event: StripeEvent;
  try {
    event = JSON.parse(raw.toString("utf8")) as StripeEvent;
  } catch {
    sendJson(res, 400, { error: "El cuerpo no es JSON válido." });
    return;
  }
  if (!event.id || !event.type) {
    sendJson(res, 400, { error: "Evento sin id o tipo." });
    return;
  }
  const { db } = await getWebhookDatabase();
  // Idempotencia: un evento ya registrado no se vuelve a aplicar.
  // Se filtra por (provider, event_id), como el UNIQUE de la DB:
  // un mismo id de evento de otro proveedor no es un duplicado.
  const existing = await db
    .select()
    .from(schema.webhookEvents)
    .where(and(eq(schema.webhookEvents.provider, "stripe"), eq(schema.webhookEvents.eventId, event.id)))
    .limit(1);
  if (existing[0]) {
    sendJson(res, 200, { received: true, duplicate: true });
    return;
  }
  const [row] = await db
    .insert(schema.webhookEvents)
    .values({ provider: "stripe", eventId: event.id, eventType: event.type, processed: false })
    .returning({ id: schema.webhookEvents.id });
  const mark = async (processed: boolean, error = "") => {
    await db.update(schema.webhookEvents).set({ processed, error, updatedAt: new Date() }).where(eq(schema.webhookEvents.id, row!.id));
  };
  try {
    const obj = event.data.object;
    if (event.type === "account.updated") {
      const accountId = String(obj.id ?? "");
      const payoutsEnabled = obj.payouts_enabled === true && obj.charges_enabled === true;
      if (accountId) {
        await db
          .update(schema.profiles)
          .set({
            payoutsEnabled,
            ...(payoutsEnabled ? { stripeOnboardingCompletedAt: new Date() } : {}),
          })
          .where(eq(schema.profiles.stripeAccountId, accountId));
      }
    } else if (event.type === "payment_intent.succeeded") {
      const piId = String(obj.id ?? "");
      const pay = piId
        ? (await db.select().from(schema.payments).where(eq(schema.payments.stripePaymentIntentId, piId)).limit(1))[0]
        : undefined;
      if (!pay) {
        // El cobro existe en Stripe pero el cliente aún no lo confirmó
        // en la app (payContract): no se liquida desde el webhook.
        await mark(false, "Cobro confirmado en Stripe sin pago en el ledger: pendiente de confirmación del cliente (payContract).");
        sendJson(res, 200, { received: true, processed: false });
        return;
      }
      // El pago ya está liquidado: el webhook solo confirma que el
      // cobro existe. La transferencia de destino queda registrada
      // cuando Stripe la emite (transfer id en latest_charge).
    } else if (event.type === "payout.paid" || event.type === "payout.failed") {
      const payoutId = String(obj.id ?? "");
      // D1: el evento de Stripe solo concilia retiros Stripe (método):
      // un retiro PayPal cuya referencia externa coincida nunca se
      // toca desde aquí (el lookup ya no es solo por referencia).
      const w = payoutId
        ? (await db
            .select()
            .from(schema.withdrawals)
            .where(and(eq(schema.withdrawals.externalReference, payoutId), eq(schema.withdrawals.method, "stripe")))
            .limit(1))[0]
        : undefined;
      if (!w) {
        await mark(false, `Sin retiro Stripe con referencia externa ${payoutId || "(vacía)"}: nada que conciliar.`);
        sendJson(res, 200, { received: true, processed: false });
        return;
      }
      const target = (event.type === "payout.paid" ? "paid" : "failed") as WithdrawalStatus;
      // D1: solo transiciones válidas desde el estado actual. Un
      // retiro `failed` (dinero ya re-acreditado a la wallet) jamás
      // resucita a `paid` sin re-debitar, y un `paid` jamás vuelve a
      // `failed` re-acreditando de más: solo `processing` acepta el
      // resultado del envío al banco.
      if (!canTransitionWithdrawal(w.status as WithdrawalStatus, target)) {
        await mark(false, `Retiro ${w.reference} en estado ${w.status}: ${event.type} no aplica (solo desde processing).`);
        sendJson(res, 200, { received: true, processed: false });
        return;
      }
      if (event.type === "payout.paid") {
        await db.update(schema.withdrawals).set({ status: "paid", paidAt: new Date(), updatedAt: new Date() }).where(eq(schema.withdrawals.id, w.id));
      } else {
        // Fallo del envío al banco: el dinero vuelve completo a la wallet.
        await db.update(schema.users).set({ walletBalanceMxn: sql`${schema.users.walletBalanceMxn} + ${w.amountMxn}` }).where(eq(schema.users.id, w.userId));
        await db
          .update(schema.withdrawals)
          .set({ status: "failed", failureReason: `Stripe payout ${payoutId} falló: ${String(obj.failure_message ?? obj.failure_code ?? "sin detalle")}`.slice(0, 500), updatedAt: new Date() })
          .where(eq(schema.withdrawals.id, w.id));
      }
    }
    await mark(true);
    sendJson(res, 200, { received: true, processed: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await mark(false, message.slice(0, 500));
    sendJson(res, 200, { received: true, processed: false, error: message });
  }
}
