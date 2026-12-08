// KYVA AGENCY — host-only privileged handlers.
// Today that is exactly one thing: the deployment's Resend
// configuration from environment variables (RESEND_API_KEY /
// RESEND_FROM), which the owner may set on the host instead of pasting
// the key into KYVA ADMIN. The values are returned to the calling
// action only — no action ever returns the API key to a client.
//
// This file is the Muse artifact runtime's handler for the
// contract. Production (Vercel) never loads it: there the contract is
// answered by api/_lib/runtime.ts, which runs inside the function
// process and reads process.env.RESEND_API_KEY / RESEND_FROM
// directly. server/src/actions.ts defines the identical contract
// descriptor locally from @hatch/space-sdk, so nothing in the action
// bundle imports "@space/privileged" anymore — that package does not
// exist outside the Muse runtime and its static import killed every
// production invocation at module load (ERR_MODULE_NOT_FOUND).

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
