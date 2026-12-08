// KYVA AGENCY — host-only privileged handlers.
// Action code is portable and must never read the host environment
// directly; the few host facts the actions need are exposed through
// these contracts and executed by the runtime's privileged runner.
// Today that is exactly one thing: the deployment's Resend
// configuration from environment variables (RESEND_API_KEY /
// RESEND_FROM), which the owner may set on the host instead of pasting
// the key into KYVA ADMIN. The values are returned to the calling
// action only — no action ever returns the API key to a client.

import { definePrivilegedContracts, definePrivilegedHandlers, z } from "@hatch/space-sdk";

export const HostContracts = definePrivilegedContracts({
  readResendEnv: {
    request: z.object({}),
    response: z.object({ apiKey: z.string(), from: z.string() }),
  },
});

export const HostHandlers = definePrivilegedHandlers(HostContracts, {
  readResendEnv: async () => ({
    apiKey: process.env.RESEND_API_KEY ?? "",
    from: process.env.RESEND_FROM ?? "",
  }),
});
