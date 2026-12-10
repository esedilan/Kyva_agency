// KYVA AGENCY — Vercel serverless function: el webhook de PayPal.
//
// PayPal llama aquí con cada evento de Payouts
// (PAYMENT.PAYOUTS-ITEM.SUCCEEDED / FAILED). La firma se verifica
// contra la API de PayPal (verify-webhook-signature) con las
// credenciales de PayPal y PAYPAL_WEBHOOK_ID: sin verificación no se
// procesa nada. En vivo la verificación usa api-m.paypal.com. Cada evento se registra en webhook_events por su id
// externo: un reintento de PayPal nunca aplica el mismo efecto dos
// veces.
//
// Como en Stripe, el webhook es RECONCILIACIÓN: el retiro lo crea y
// aprueba KYVA ADMIN (adminReviewWithdrawal); aquí solo se confirma
// que el dinero llegó al email del proveedor (SUCCEEDED -> paid) o
// que falló (FAILED -> failed + re-acreditación completa a la wallet).

import type { IncomingMessage, ServerResponse } from "node:http";
import { and, eq, sql } from "drizzle-orm";
import { getWebhookDatabase } from "./_lib/runtime.js";
import * as schema from "../server/src/schema.js";
import {
  canTransitionWithdrawal,
  getPaymentConfig,
  getPayPalAccessToken,
  paypalApiBase,
  type WithdrawalStatus,
} from "../server/src/payment-providers.js";

export const config = { maxDuration: 30 };

function sendJson(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks).toString("utf8");
}

type PayPalEvent = {
  id: string;
  event_type: string;
  resource: Record<string, unknown>;
};

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const cfg = getPaymentConfig();
  const webhookId = process.env.PAYPAL_WEBHOOK_ID ?? "";
  if (!cfg.paypalConfigured || !webhookId) {
    sendJson(res, 400, { error: "Webhook de PayPal no configurado: faltan PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET / PAYPAL_WEBHOOK_ID en Vercel." });
    return;
  }
  const raw = await readBody(req);
  let event: PayPalEvent;
  try {
    event = JSON.parse(raw) as PayPalEvent;
  } catch {
    sendJson(res, 400, { error: "El cuerpo no es JSON válido." });
    return;
  }
  if (!event.id || !event.event_type) {
    sendJson(res, 400, { error: "Evento sin id o tipo." });
    return;
  }
  // Verificación de firma de PayPal (el webhook_id es el del webhook
  // creado en el Dashboard de PayPal para esta URL).
  try {
    const token = await getPayPalAccessToken(fetch, cfg);
    const verifyRes = await fetch(`${paypalApiBase(cfg.paypalMode)}/v1/notifications/verify-webhook-signature`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        auth_algo: req.headers["paypal-auth-algo"] ?? "",
        cert_url: req.headers["paypal-cert-url"] ?? "",
        transmission_id: req.headers["paypal-transmission-id"] ?? "",
        transmission_sig: req.headers["paypal-transmission-sig"] ?? "",
        transmission_time: req.headers["paypal-transmission-time"] ?? "",
        webhook_id: webhookId,
        webhook_event: event,
      }),
    });
    const verify = (await verifyRes.json().catch(() => ({}))) as { verification_status?: string };
    if (verify.verification_status !== "SUCCESS") {
      sendJson(res, 400, { error: "Firma del webhook de PayPal inválida." });
      return;
    }
  } catch (err) {
    sendJson(res, 400, { error: `No se pudo verificar la firma de PayPal: ${err instanceof Error ? err.message : String(err)}` });
    return;
  }
  const { db } = await getWebhookDatabase();
  // Idempotencia por (provider, event_id), como el UNIQUE de la DB.
  const existing = await db
    .select()
    .from(schema.webhookEvents)
    .where(and(eq(schema.webhookEvents.provider, "paypal"), eq(schema.webhookEvents.eventId, event.id)))
    .limit(1);
  if (existing[0]) {
    sendJson(res, 200, { received: true, duplicate: true });
    return;
  }
  const [row] = await db
    .insert(schema.webhookEvents)
    .values({ provider: "paypal", eventId: event.id, eventType: event.event_type, processed: false })
    .returning({ id: schema.webhookEvents.id });
  const mark = async (processed: boolean, error = "") => {
    await db.update(schema.webhookEvents).set({ processed, error, updatedAt: new Date() }).where(eq(schema.webhookEvents.id, row!.id));
  };
  try {
    if (event.event_type === "PAYMENT.PAYOUTS-ITEM.SUCCEEDED" || event.event_type === "PAYMENT.PAYOUTS-ITEM.FAILED") {
      const batchId = String(event.resource.payout_batch_id ?? "");
      // D1: el evento de PayPal solo concilia retiros PayPal (método),
      // nunca un retiro Stripe cuya referencia externa coincida.
      const w = batchId
        ? (await db
            .select()
            .from(schema.withdrawals)
            .where(and(eq(schema.withdrawals.externalReference, batchId), eq(schema.withdrawals.method, "paypal")))
            .limit(1))[0]
        : undefined;
      if (!w) {
        await mark(false, `Sin retiro PayPal con referencia externa ${batchId || "(vacía)"}: nada que conciliar.`);
        sendJson(res, 200, { received: true, processed: false });
        return;
      }
      const target = (event.event_type === "PAYMENT.PAYOUTS-ITEM.SUCCEEDED" ? "paid" : "failed") as WithdrawalStatus;
      // D1: solo transiciones válidas desde el estado actual. Un
      // retiro `failed` (dinero ya re-acreditado) jamás resucita a
      // `paid` sin re-debitar, y un `paid` jamás vuelve a `failed`.
      if (!canTransitionWithdrawal(w.status as WithdrawalStatus, target)) {
        await mark(false, `Retiro ${w.reference} en estado ${w.status}: ${event.event_type} no aplica (solo desde processing).`);
        sendJson(res, 200, { received: true, processed: false });
        return;
      }
      if (event.event_type === "PAYMENT.PAYOUTS-ITEM.SUCCEEDED") {
        await db.update(schema.withdrawals).set({ status: "paid", paidAt: new Date(), updatedAt: new Date() }).where(eq(schema.withdrawals.id, w.id));
      } else {
        await db.update(schema.users).set({ walletBalanceMxn: sql`${schema.users.walletBalanceMxn} + ${w.amountMxn}` }).where(eq(schema.users.id, w.userId));
        await db
          .update(schema.withdrawals)
          .set({ status: "failed", failureReason: `PayPal payout ${String(event.resource.payout_item_id ?? batchId)} falló: ${String((event.resource as { errors?: { message?: string } }).errors?.message ?? "sin detalle")}`.slice(0, 500), updatedAt: new Date() })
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
