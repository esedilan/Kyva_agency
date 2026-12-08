// KYVA AGENCY — Vercel serverless function: blob delivery.
//
// Avatars, profile banners and cédula images are stored as rows in the
// persistent production database (see api/_lib/runtime.ts); the URLs
// the actions hand to the client point here: /api/blob?key=<key>.
// Keys are the unguessable per-upload keys the actions generate.

import type { IncomingMessage, ServerResponse } from "node:http";
import { readBlob } from "./_lib/runtime.js";

export const config = { maxDuration: 30 };

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Method not allowed." }));
    return;
  }
  const url = new URL(req.url ?? "", "https://kyva.local");
  const key = url.searchParams.get("key") ?? "";
  if (!key) {
    res.statusCode = 400;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Missing blob key." }));
    return;
  }
  const blob = await readBlob(key);
  if (!blob) {
    res.statusCode = 404;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Blob not found." }));
    return;
  }
  res.statusCode = 200;
  res.setHeader("content-type", blob.contentType || "application/octet-stream");
  res.setHeader("content-length", String(blob.bytes.length));
  res.setHeader("cache-control", "private, max-age=3600");
  res.setHeader("x-content-type-options", "nosniff");
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  res.end(Buffer.from(blob.bytes));
}
