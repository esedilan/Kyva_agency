// Typed RPC client. Types come straight from `server/src/actions.ts` — no
// codegen. `createActionClient` returns a proxy that POSTs `{action, args}`
// to `./actions` and returns the typed response.
//
// `import type { Actions }` is type-only by design: the client bundle never
// pulls in any server runtime (bun:sqlite, file APIs, etc.). With
// `verbatimModuleSyntax: true`, dropping `type` is a compile error.
//
// Security (2026-12-08 audit): sign-in mints a random session token that
// the server proves before running any non-public action (see
// api/_lib/runtime.ts). The token lives in localStorage next to the
// signed-in user id and is sent as `Authorization: Bearer <token>` on
// every action call via the custom fetch below. The token is a bearer
// credential for the account — it is never rendered in the UI and never
// sent to any origin other than the app's own actions endpoint.

import type { Actions } from "../../server/src/actions";
import { createActionClient } from "@hatch/space-sdk/client";

const SESSION_TOKEN_KEY = "kyva.sessionToken";

export function getSessionToken(): string | null {
  try {
    return localStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function storeSessionToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(SESSION_TOKEN_KEY, token);
    else localStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    // Storage unavailable (private mode, blocked cookies): the session
    // simply does not persist across reloads.
  }
}

export function clearSessionToken(): void {
  storeSessionToken(null);
}

function sessionFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const token = getSessionToken();
  if (!token) return fetch(input, init);
  const headers = new Headers(init?.headers);
  headers.set("authorization", `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}

export const api = createActionClient<typeof Actions>({
  // Bun's fetch carries a `preconnect` helper the plain wrapper does
  // not — the SDK only ever calls it as a function, so the cast is safe.
  fetch: sessionFetch as typeof fetch,
});

// Re-exported for convenience so client code can do
//
//     import { api, type ApiResponse } from "./api";
//     type Article = ApiResponse<typeof api, "listArticles">["articles"][number];
//
// They are also available directly from "@hatch/space-sdk/client".
export type { ApiRequest, ApiResponse } from "@hatch/space-sdk/client";
