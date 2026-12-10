// KYVA API PÚBLICA v1 — envoltorio compartido de los endpoints
// serverless de Vercel (api/v1/*.ts). Cada archivo de endpoint es
// una línea que llama a `serveV1`; toda la lógica vive en
// api/_lib/public-api.ts, que es la misma que prueba el sandbox.
import type { IncomingMessage, ServerResponse } from "node:http";
import { getDatabase } from "./runtime.js";
import { handlePublicApi } from "./public-api.js";

export const config = { maxDuration: 30 };

export default async function serveV1(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/api/v1/health", "https://kyva.local");
  const query: Record<string, string | string[] | undefined> = {};
  for (const key of url.searchParams.keys()) {
    const values = url.searchParams.getAll(key);
    query[key] = values.length > 1 ? values : values[0];
  }
  try {
    const { db } = await getDatabase();
    const result = await handlePublicApi(db, {
      method: req.method ?? "GET",
      path: url.pathname,
      query,
      authorization: typeof req.headers.authorization === "string" ? req.headers.authorization : undefined,
    });
    res.statusCode = result.status;
    for (const [k, v] of Object.entries(result.headers)) res.setHeader(k, v);
    res.end(JSON.stringify(result.body));
  } catch (err) {
    res.statusCode = 500;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: { code: "server_error", message: err instanceof Error ? err.message.slice(0, 200) : "Error del servidor." } }));
  }
}
