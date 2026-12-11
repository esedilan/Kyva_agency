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
  readInferenceEnv: {
    request: z.object({}),
    response: z.object({ configured: z.boolean() }),
  },
  // KYVA CONNECT voice-note transcription (2026-12-10, opt-in per
  // note): the ONLY path where chat audio leaves the platform, and it
  // runs exclusively when a participant taps "Transcribir" on one
  // voice note and confirms the notice. The host calls the OpenAI
  // transcription API with the deployment's own key (OPENAI_API_KEY /
  // AI_API_KEY from the environment — the key value never reaches
  // action code or the client). Without a key the contract answers
  // ok:false / reason:"not_configured" and the UI shows an honest
  // "transcription unavailable" state — never an invented text.
  transcribeAudio: {
    request: z.object({ dataBase64: z.string(), mimeType: z.string() }),
    response: z.object({ ok: z.boolean(), text: z.string(), reason: z.string() }),
  },
});

const TRANSCRIBE_EXT: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
};

async function transcribeWithOpenAi(dataBase64: string, mimeType: string): Promise<{ ok: boolean; text: string; reason: string }> {
  const apiKey = process.env.OPENAI_API_KEY ?? process.env.AI_API_KEY ?? "";
  if (!apiKey) return { ok: false, text: "", reason: "not_configured" };
  const ext = TRANSCRIBE_EXT[mimeType] ?? "webm";
  try {
    const bytes = Buffer.from(dataBase64, "base64");
    const form = new FormData();
    form.append("file", new Blob([bytes], { type: mimeType }), `voice.${ext}`);
    form.append("model", "whisper-1");
    const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) return { ok: false, text: "", reason: "provider_error" };
    const out = (await res.json()) as { text?: unknown };
    const text = typeof out.text === "string" ? out.text.trim() : "";
    if (!text) return { ok: false, text: "", reason: "empty_result" };
    return { ok: true, text, reason: "" };
  } catch {
    return { ok: false, text: "", reason: "provider_error" };
  }
}

export const HostHandlers = definePrivilegedHandlers(HostContracts, {
  readResendEnv: async () => ({
    apiKey: process.env.RESEND_API_KEY ?? "",
    from: process.env.RESEND_FROM ?? "",
  }),
  readInferenceEnv: async () => ({
    configured: Boolean(process.env.OPENAI_API_KEY ?? process.env.AI_API_KEY),
  }),
  transcribeAudio: async (args) => transcribeWithOpenAi(args.dataBase64, args.mimeType),
});
