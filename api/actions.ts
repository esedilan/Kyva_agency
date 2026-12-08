// KYVA AGENCY — Vercel serverless function: the actions endpoint.
//
// The web client POSTs { action, args, actionCallId } to /actions
// (vercel.json rewrites /actions → /api/actions). This function hands
// the call to the production runtime adapter (api/_lib/runtime.ts),
// which runs the SAME handlers from server/src/actions.ts against the
// persistent production database. Response contract, identical to the
// Muse runtime: 200 { data } on success, non-200 { error } on failure.

import type { IncomingMessage, ServerResponse } from "node:http";
import { dispatchAction } from "./_lib/runtime.js";

export const config = { maxDuration: 60 };

function sendJson(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(payload);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks).toString("utf8");
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed: the actions endpoint only accepts POST." });
    return;
  }
  // CSRF guard: this endpoint is only ever called by KYVA's own web
  // client (same origin) and by the Muse platform runtime. A POST
  // from another website's page (cross-origin form / fetch) is
  // refused outright — a signed-in visitor's browser must not be
  // usable as a confused deputy. Requests with no Origin/Referer
  // (server-to-server, curl, the Muse runtime) are allowed through;
  // authentication is still enforced per action by dispatchAction.
  const origin = req.headers.origin;
  const referer = req.headers.referer;
  const host = req.headers.host;
  const sameOrigin = (value: string | undefined): boolean => {
    if (!value) return true;
    try {
      return new URL(value, `https://${host ?? "localhost"}`).host === host;
    } catch {
      return false;
    }
  };
  if ((origin && !sameOrigin(origin)) || (referer && !sameOrigin(referer))) {
    sendJson(res, 403, { error: "Cross-origin requests are not allowed on the actions endpoint." });
    return;
  }
  let parsed: { action?: unknown; args?: unknown };
  try {
    parsed = JSON.parse(await readBody(req)) as { action?: unknown; args?: unknown };
  } catch {
    sendJson(res, 400, { error: "The request body is not valid JSON." });
    return;
  }
  if (typeof parsed.action !== "string" || parsed.action.length === 0) {
    sendJson(res, 400, { error: "The request does not name an action." });
    return;
  }
  // Session token (see api/_lib/runtime.ts): the client sends
  // `Authorization: Bearer <token>` after sign-in; dispatchAction
  // proves the caller owns the account id in the arguments.
  const authHeader = req.headers.authorization;
  const sessionToken =
    typeof authHeader === "string" && authHeader.startsWith("Bearer ")
      ? authHeader.slice("Bearer ".length).trim()
      : undefined;
  const result = await dispatchAction(parsed.action, parsed.args ?? {}, { sessionToken });
  sendJson(res, result.status, result.body);
}
