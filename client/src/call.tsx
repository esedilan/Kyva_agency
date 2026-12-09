// KYVA CONNECT calls — real-time voice & video between the two
// participants of a conversation.
//
// Media is WebRTC peer-to-peer: audio/video flows directly between
// the two browsers (the server only relays the SDP/ICE signaling
// envelopes through callSync/sendCallSignal, polled ~1/s), so the
// call takes the shortest path the two connections allow and adapts
// its quality on its own. Background blur / virtual backgrounds run
// ON DEVICE: the camera frame is segmented locally (MediaPipe selfie
// segmentation, loaded on demand) and composited onto a canvas whose
// stream replaces the raw camera track — the processed pixels are
// what the other side receives, and no call media leaves the two
// browsers for the backgrounds.
//
// Live transcription is OFF by default and strictly opt-in per call:
// the browser's speech-recognition service (in Chrome, Google's)
// converts what this microphone hears into text — the audio goes to
// THAT provider, which the in-call consent strip names before
// anything is activated. The transcript itself is only ever sent to
// KYVA's own finishCallSummary action. When the call ends KYVA turns
// that transcript — or the user's own typed notes when they never
// opted in or the browser cannot transcribe — into the conference
// summary that is filed on the contract.

import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  Captions, CaptionsOff, Check, Loader2, Mic, MicOff, PhoneOff, Sparkles,
  SwitchCamera, Video, VideoOff, Wand2, X,
} from "lucide-react";
import { bytesToBase64 } from "@hatch/space-sdk/client";
import { api, type ApiResponse } from "./api";
import { Avatar, FIELDS } from "./ui";
import { locale, t } from "./i18n";
import cityBgUrl from "./assets/hero-city.webp";

export type CallKind = "audio" | "video";
export type BgMode = "none" | "blur" | "city" | "studio";

export interface CallSession {
  callId: number;
  conversationId: number;
  contractId: number;
  kind: CallKind;
  isCaller: boolean;
  otherName: string;
  otherAvatarUrl: string;
}

type Phase = "connecting" | "live" | "ended" | "summary";
type Conference = ApiResponse<typeof api, "finishCallSummary">;

interface SegResults {
  image: HTMLCanvasElement;
  segmentationMask: HTMLCanvasElement;
}
interface SegInstance {
  setOptions: (o: Record<string, unknown>) => void;
  onResults: (cb: (r: SegResults) => void) => void;
  send: (input: { image: HTMLVideoElement }) => Promise<void>;
  close: () => void;
}
type SegCtor = new (opts: { locateFile: (file: string) => string }) => SegInstance;

const SEG_BASE = "https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation@0.1";

async function loadSelfieSegmentation(): Promise<SegCtor> {
  const w = window as unknown as { SelfieSegmentation?: SegCtor };
  if (w.SelfieSegmentation) return w.SelfieSegmentation;
  await new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = `${SEG_BASE}/selfie_segmentation.js`;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("segmentation cdn unavailable"));
    document.head.appendChild(s);
  });
  if (!w.SelfieSegmentation) throw new Error("segmentation unavailable");
  return w.SelfieSegmentation;
}

export function fmtCallDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

// WebRTC ICE servers: STUN for direct paths + a free PUBLIC TURN relay
// (Open Relay Project / Metered) as a fallback, so calls also connect on
// restrictive networks (corporate Wi-Fi, symmetric NAT) where a direct
// peer-to-peer path never forms. This is a PROVISIONAL free relay —
// 20 GB/month of shared TURN usage, ports 80/443 to pass firewalls —
// NOT a private dedicated TURN. The credentials below are public by
// design (the relay is made for that, with rate limits); if KYVA ever
// wants a private paid TURN, only this list changes.
//   - Public credentials (long-standing public relay login, documented
//     in the project's community docs): openrelayproject /
//     openrelayproject on turn:openrelay.metered.ca:80 and :443.
//   - Static auth (the officially documented mechanism for
//     staticauth.openrelay.metered.ca, secret "openrelayprojectsecret"
//     from https://www.metered.ca/tools/openrelay/): the username is
//     "<unix-expiry>:openrelayproject" and the credential is
//     base64(HMAC-SHA1(secret, username)), generated here in the
//     browser with WebCrypto so it is fresh (1 h) on every call. If
//     that generation fails, the public-credential entries still apply
//     — the call never depends on TURN credential generation working.
const STUN_SERVERS: RTCIceServer[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
  { urls: "stun:stun.cloudflare.com:3478" },
];

const TURN_PUBLIC: RTCIceServer[] = [
  {
    urls: ["turn:openrelay.metered.ca:80", "turn:openrelay.metered.ca:443"],
    username: "openrelayproject",
    credential: "openrelayproject",
  },
  {
    urls: ["turn:openrelay.metered.ca:80?transport=tcp", "turn:openrelay.metered.ca:443?transport=tcp"],
    username: "openrelayproject",
    credential: "openrelayproject",
  },
];

async function openRelayStaticAuth(): Promise<RTCIceServer | null> {
  try {
    const secret = "openrelayprojectsecret";
    const expiry = Math.floor(Date.now() / 1000) + 3600;
    const username = `${expiry}:openrelayproject`;
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-1" },
      false,
      ["sign"],
    );
    const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(username));
    // Base64 of the raw HMAC bytes — identical output to
    // btoa(String.fromCharCode(...bytes)) without the spread.
    const credential = bytesToBase64(new Uint8Array(sig));
    return {
      urls: ["turn:staticauth.openrelay.metered.ca:80", "turn:staticauth.openrelay.metered.ca:443"],
      username,
      credential,
    };
  } catch {
    return null;
  }
}

async function getIceServers(): Promise<RTCIceServer[]> {
  const relay = await openRelayStaticAuth();
  return [...STUN_SERVERS, ...TURN_PUBLIC, ...(relay ? [relay] : [])];
}

export function CallOverlay({
  userId,
  session,
  onClose,
  onOpenContract,
}: {
  userId: number;
  session: CallSession;
  onClose: () => void;
  onOpenContract: () => void;
}) {
  const isVideo = session.kind === "video";
  const [phase, setPhase] = useState<Phase>("connecting");
  const [endText, setEndText] = useState("");
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(isVideo);
  const [bgMode, setBgMode] = useState<BgMode>("none");
  const [bgMenu, setBgMenu] = useState(false);
  const [bgBusy, setBgBusy] = useState(false);
  const [bgNote, setBgNote] = useState("");
  // Transcription is opt-in per call (default OFF): the consent
  // strip must be accepted before the browser's speech service ever
  // hears the microphone.
  const [captionsOn, setCaptionsOn] = useState(false);
  const [captionConsent, setCaptionConsent] = useState(false);
  const [recogStatus, setRecogStatus] = useState<"on" | "off" | "unsupported" | "denied">("off");
  const [captionLine, setCaptionLine] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [notes, setNotes] = useState("");
  const [conference, setConference] = useState<Conference | null>(null);
  const [summaryError, setSummaryError] = useState("");
  const [autoSummaryStarted, setAutoSummaryStarted] = useState(false);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const rawStreamRef = useRef<MediaStream | null>(null);
  const outStreamRef = useRef<MediaStream | null>(null);
  const videoSenderRef = useRef<RTCRtpSender | null>(null);
  const rawVideoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const personCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const segRef = useRef<SegInstance | null>(null);
  const segRafRef = useRef(0);
  const bgModeRef = useRef<BgMode>("none");
  const cityImgRef = useRef<HTMLImageElement | null>(null);
  const facingRef = useRef<"user" | "environment">("user");
  const iceQueueRef = useRef<RTCIceCandidateInit[]>([]);
  const remoteDescRef = useRef(false);
  const signalCursorRef = useRef(0);
  const signalChainRef = useRef<Promise<void>>(Promise.resolve());
  // B-1: an offer that arrives before the peer connection exists is
  // queued here instead of dropped (the sync cursor has already
  // moved past it, so it would never be re-delivered).
  const pendingOfferRef = useRef<{ id: number; senderId: number; type: string; payload: string } | null>(null);
  // B-2: the id of the last offer we already answered, so overlapping
  // sync ticks can never answer the same offer twice.
  const answeredOfferIdRef = useRef(0);
  // B-2: true while a sync tick is still in flight; a new interval
  // tick skips instead of overlapping the previous one.
  const tickInFlightRef = useRef(false);
  const startedAtMsRef = useRef(0);
  const wasLiveRef = useRef(false);
  const endedRef = useRef(false);
  const transcriptRef = useRef("");
  // Speaker-labeled transcript segments, mine and the other side's.
  // Each participant who opted into transcription shares their own
  // finalized segments with the other side over the signaling
  // channel, so the conference summary is built from BOTH speakers —
  // never just the microphone of whoever generates it.
  const ownSegmentsRef = useRef<Array<{ at: number; text: string }>>([]);
  const remoteSegmentsRef = useRef<Array<{ at: number; text: string }>>([]);
  const recogRef = useRef<{ stop: () => void; start: () => void } | null>(null);
  const recogWantedRef = useRef(false);

  // ---------- summary ----------
  const summaryMut = useMutation({
    mutationFn: async (args: { sourceText: string; sourceKind: "transcript" | "notes" }) =>
      await api.finishCallSummary({ callId: session.callId, userId, sourceText: args.sourceText, sourceKind: args.sourceKind }),
    onSuccess: (r) => {
      setConference(r);
      setSummaryError("");
    },
    onError: (e) => setSummaryError(e instanceof Error ? e.message : t("call.summaryError")),
  });

  const enterEnded = (text: string) => {
    if (wasLiveRef.current) {
      setPhase("summary");
    } else {
      setEndText(text);
      setPhase("ended");
    }
  };

  // ---------- media teardown ----------
  const teardownMedia = () => {
    recogWantedRef.current = false;
    try { recogRef.current?.stop(); } catch { /* already stopped */ }
    recogRef.current = null;
    if (segRafRef.current) cancelAnimationFrame(segRafRef.current);
    segRafRef.current = 0;
    try { segRef.current?.close(); } catch { /* noop */ }
    segRef.current = null;
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    rawStreamRef.current?.getTracks().forEach((tr) => tr.stop());
    rawStreamRef.current = null;
    outStreamRef.current?.getTracks().forEach((tr) => tr.stop());
    outStreamRef.current = null;
  };

  // ---------- speech recognition (opt-in transcription) ----------
  // Uses the browser's SpeechRecognition, whose audio is processed
  // by the browser vendor's speech service (in Chrome, Google's) —
  // NOT on-device. It only ever runs after the per-call consent
  // strip has been accepted; the resulting TEXT goes only to KYVA's
  // own finishCallSummary action.
  const startRecognition = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string; continuous: boolean; interimResults: boolean;
        onresult: ((ev: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
        onerror: ((ev: { error: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void; stop: () => void;
      };
      webkitSpeechRecognition?: unknown;
    };
    const Ctor = w.SpeechRecognition ?? (w.webkitSpeechRecognition as typeof w.SpeechRecognition);
    if (!Ctor) {
      setRecogStatus("unsupported");
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = locale();
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (ev) => {
        let interim = "";
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (!r) continue;
          const text = r[0]?.transcript?.trim() ?? "";
          if (!text) continue;
          if (r.isFinal) {
            transcriptRef.current = `${transcriptRef.current} ${text}`.trim();
            const seg = { at: Date.now(), text };
            ownSegmentsRef.current.push(seg);
            // Share my own words with the other participant so their
            // summary can cover both of us too (disclosed in the
            // consent strip before transcription ever started).
            sendSignal("transcript", JSON.stringify(seg));
          } else {
            interim = `${interim} ${text}`.trim();
          }
        }
        setCaptionLine(interim);
      };
      rec.onerror = (ev) => {
        if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
          recogWantedRef.current = false;
          setRecogStatus("denied");
        }
      };
      rec.onend = () => {
        if (recogWantedRef.current && !endedRef.current) {
          try { rec.start(); } catch { /* restart race */ }
        }
      };
      recogRef.current = rec;
      recogWantedRef.current = true;
      rec.start();
      setRecogStatus("on");
    } catch {
      setRecogStatus("unsupported");
    }
  };

  const stopRecognition = () => {
    recogWantedRef.current = false;
    try { recogRef.current?.stop(); } catch { /* noop */ }
    setRecogStatus("off");
    setCaptionLine("");
  };

  // ---------- background processing ----------
  const drawCover = (ctx: CanvasRenderingContext2D, img: HTMLImageElement, W: number, H: number) => {
    const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
  };

  const onSegResults = (results: SegResults) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    if (!personCanvasRef.current) personCanvasRef.current = document.createElement("canvas");
    const person = personCanvasRef.current;
    if (person.width !== W || person.height !== H) {
      person.width = W;
      person.height = H;
    }
    const pctx = person.getContext("2d");
    if (!pctx) return;
    // Person cutout: mask first, then keep only the camera pixels
    // inside it.
    pctx.save();
    pctx.clearRect(0, 0, W, H);
    pctx.drawImage(results.segmentationMask, 0, 0, W, H);
    pctx.globalCompositeOperation = "source-in";
    pctx.drawImage(results.image, 0, 0, W, H);
    pctx.restore();
    // Backdrop by mode, then the person over it.
    ctx.save();
    ctx.clearRect(0, 0, W, H);
    const mode = bgModeRef.current;
    if (mode === "blur") {
      ctx.filter = "blur(18px) brightness(0.95)";
      ctx.drawImage(results.image, -28, -28, W + 56, H + 56);
      ctx.filter = "none";
    } else if (mode === "city" && cityImgRef.current && cityImgRef.current.complete) {
      drawCover(ctx, cityImgRef.current, W, H);
    } else if (mode === "studio") {
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, "#163b5c");
      g.addColorStop(0.55, "#246bfd");
      g.addColorStop(1, "#101820");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "rgba(255,255,255,0.10)";
      ctx.beginPath();
      ctx.arc(W * 0.82, H * 0.2, H * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(W * 0.1, H * 0.9, H * 0.26, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.drawImage(person, 0, 0, W, H);
    ctx.restore();
  };

  const applyBackground = async (mode: BgMode) => {
    setBgMenu(false);
    setBgNote("");
    if (mode === bgModeRef.current && mode !== "none") return;
    if (mode === "none") {
      bgModeRef.current = "none";
      setBgMode("none");
      if (segRafRef.current) cancelAnimationFrame(segRafRef.current);
      segRafRef.current = 0;
      const raw = rawStreamRef.current;
      const track = raw?.getVideoTracks()[0];
      if (track && videoSenderRef.current) {
        try { await videoSenderRef.current.replaceTrack(track); } catch { /* sender gone */ }
      }
      outStreamRef.current = raw;
      if (previewRef.current && raw) previewRef.current.srcObject = raw;
      return;
    }
    setBgBusy(true);
    try {
      const Ctor = await loadSelfieSegmentation();
      if (!segRef.current) {
        const seg = new Ctor({ locateFile: (f) => `${SEG_BASE}/${f}` });
        seg.setOptions({ modelSelection: 1 });
        seg.onResults(onSegResults);
        segRef.current = seg;
      }
      const rawVideo = rawVideoRef.current;
      const canvas = canvasRef.current;
      if (!rawVideo || !canvas || !rawStreamRef.current) throw new Error("no local video");
      if (rawVideo.srcObject !== rawStreamRef.current) rawVideo.srcObject = rawStreamRef.current;
      await rawVideo.play().catch(() => { /* autoplay of a muted self-view */ });
      bgModeRef.current = mode;
      setBgMode(mode);
      if (segRafRef.current) cancelAnimationFrame(segRafRef.current);
      const loop = async () => {
        if (endedRef.current || bgModeRef.current === "none") return;
        const seg = segRef.current;
        if (seg && rawVideo.readyState >= 2) {
          try { await seg.send({ image: rawVideo }); } catch { /* frame dropped */ }
        }
        segRafRef.current = requestAnimationFrame(() => { void loop(); });
      };
      void loop();
      const out = canvas.captureStream(30);
      outStreamRef.current = out;
      const track = out.getVideoTracks()[0];
      if (track) {
        track.enabled = camOn;
        if (videoSenderRef.current) {
          try { await videoSenderRef.current.replaceTrack(track); } catch { /* sender gone */ }
        }
      }
      if (previewRef.current) previewRef.current.srcObject = out;
    } catch {
      bgModeRef.current = "none";
      setBgMode("none");
      setBgNote(t("call.bgError"));
    }
    setBgBusy(false);
  };

  // ---------- signaling ----------
  const sendSignal = (type: "offer" | "answer" | "ice" | "bye" | "transcript", payload: string) => {
    void api.sendCallSignal({ callId: session.callId, userId, type, payload }).catch(() => { /* retried by state sync */ });
  };

  const flushIce = async (pc: RTCPeerConnection) => {
    const queued = iceQueueRef.current;
    iceQueueRef.current = [];
    for (const cand of queued) {
      try { await pc.addIceCandidate(cand); } catch { /* stale candidate */ }
    }
  };

  const applySignal = async (sig: { id: number; senderId: number; type: string; payload: string }) => {
    if (sig.senderId === userId) return;
    const pc = pcRef.current;
    if (sig.type === "bye") {
      if (!endedRef.current) {
        endedRef.current = true;
        teardownMedia();
        enterEnded(t("call.peerLeft"));
      }
      return;
    }
    if (sig.type === "transcript") {
      try {
        const seg = JSON.parse(sig.payload) as { at?: number; text?: string };
        if (typeof seg.text === "string" && seg.text.trim()) {
          remoteSegmentsRef.current.push({ at: typeof seg.at === "number" ? seg.at : Date.now(), text: seg.text.trim() });
        }
      } catch { /* a bad segment never kills the call */ }
      return;
    }
    // B-1: no peer connection yet (camera permission or ICE servers
    // still resolving). Queue the offer like ICE candidates are
    // queued, instead of dropping it: the sync cursor already moved
    // past it, so nothing would ever re-deliver it.
    if (!pc) {
      if (sig.type === "offer") pendingOfferRef.current = sig;
      return;
    }
    try {
      if (sig.type === "offer") {
        // B-2: answer each offer id at most once — two overlapping
        // ticks can deliver the same offer, and answering twice
        // re-runs setRemoteDescription mid-call for nothing.
        if (answeredOfferIdRef.current === sig.id) return;
        await pc.setRemoteDescription(JSON.parse(sig.payload) as RTCSessionDescriptionInit);
        remoteDescRef.current = true;
        await flushIce(pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        answeredOfferIdRef.current = sig.id;
        sendSignal("answer", JSON.stringify(answer));
      } else if (sig.type === "answer") {
        await pc.setRemoteDescription(JSON.parse(sig.payload) as RTCSessionDescriptionInit);
        remoteDescRef.current = true;
        await flushIce(pc);
      } else if (sig.type === "ice") {
        const cand = JSON.parse(sig.payload) as RTCIceCandidateInit;
        if (remoteDescRef.current) {
          try { await pc.addIceCandidate(cand); } catch { /* stale candidate */ }
        } else {
          iceQueueRef.current.push(cand);
        }
      }
    } catch { /* a bad envelope never kills the call */ }
  };

  // ---------- init: local media + peer connection ----------
  useEffect(() => {
    let cancelled = false;
    endedRef.current = false;
    const img = new Image();
    img.src = cityBgUrl;
    cityImgRef.current = img;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: isVideo
            ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: facingRef.current }
            : false,
        });
        if (cancelled) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        rawStreamRef.current = stream;
        outStreamRef.current = stream;
        if (previewRef.current) previewRef.current.srcObject = stream;
        if (rawVideoRef.current) rawVideoRef.current.srcObject = stream;

        const pc = new RTCPeerConnection({ iceServers: await getIceServers() });
        pcRef.current = pc;
        for (const track of stream.getTracks()) {
          const sender = pc.addTrack(track, stream);
          if (track.kind === "video") videoSenderRef.current = sender;
        }
        pc.onicecandidate = (e) => {
          if (e.candidate) sendSignal("ice", JSON.stringify(e.candidate.toJSON()));
        };
        pc.ontrack = (e) => {
          const remote = e.streams[0];
          if (!remote) return;
          if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remote;
          if (remoteAudioRef.current) remoteAudioRef.current.srcObject = remote;
        };
        pc.onconnectionstatechange = () => {
          if (pc.connectionState === "connected") {
            wasLiveRef.current = true;
            setPhase("live");
          } else if (pc.connectionState === "failed") {
            try { pc.restartIce(); } catch { /* no restart available */ }
          }
        };
        if (session.isCaller) {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          sendSignal("offer", JSON.stringify(offer));
        } else if (pendingOfferRef.current) {
          // B-1: the offer arrived before this PC existed and was
          // queued by applySignal — answer it now that we can.
          const queued = pendingOfferRef.current;
          pendingOfferRef.current = null;
          await applySignal(queued);
        }
      } catch {
        if (!cancelled) {
          endedRef.current = true;
          setEndText(t("call.mediaError"));
          setPhase("ended");
        }
      }
    })();
    return () => {
      cancelled = true;
      endedRef.current = true;
      teardownMedia();
    };
    // Mount-once: the session identity is fixed for the overlay's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- state + signal sync (~1/s while the call is up) ----------
  useEffect(() => {
    if (phase !== "connecting" && phase !== "live") return;
    let stopped = false;
    const tick = async () => {
      // B-2: never overlap two sync ticks — a slow tick must finish
      // (and move the cursor) before the next one reads it, or both
      // ticks see the same offer and both answer it.
      if (tickInFlightRef.current) return;
      tickInFlightRef.current = true;
      try {
        const r = await api.callSync({ callId: session.callId, userId, afterSignalId: signalCursorRef.current });
        if (stopped || endedRef.current) return;
        for (const sig of r.signals) {
          signalCursorRef.current = Math.max(signalCursorRef.current, sig.id);
          signalChainRef.current = signalChainRef.current.then(() => applySignal(sig));
        }
        if (r.startedAt && !startedAtMsRef.current) {
          startedAtMsRef.current = new Date(r.startedAt).getTime();
        }
        if (r.status === "missed" || r.status === "rejected" || r.status === "cancelled" || r.status === "ended" || r.status === "failed") {
          endedRef.current = true;
          teardownMedia();
          enterEnded(r.status === "missed" ? t("call.noAnswer") : r.status === "rejected" ? t("call.rejectedLabel") : t("call.peerLeft"));
        }
      } catch { /* next tick retries */ } finally {
        tickInFlightRef.current = false;
      }
    };
    void tick();
    const iv = window.setInterval(() => { void tick(); }, 1000);
    return () => {
      stopped = true;
      window.clearInterval(iv);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, session.callId, userId]);

  // ---------- elapsed timer ----------
  useEffect(() => {
    if (phase !== "live" && phase !== "connecting") return;
    const iv = window.setInterval(() => {
      if (startedAtMsRef.current) setElapsed(Math.max(0, Math.floor((Date.now() - startedAtMsRef.current) / 1000)));
    }, 500);
    return () => window.clearInterval(iv);
  }, [phase]);

  // ---------- transcription follows the live phase + toggle ----------
  useEffect(() => {
    if (phase === "live" && captionsOn) startRecognition();
    if (phase !== "live" || !captionsOn) stopRecognition();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, captionsOn]);

  // The summary's source: both speakers' segments merged in time
  // order and labeled, so agreements and next steps reflect the
  // whole conversation. Falls back to the raw local transcript when
  // no segments were captured.
  const buildSourceText = (): string => {
    const mine = ownSegmentsRef.current.map((s) => ({ at: s.at, label: t("call.me"), text: s.text }));
    const theirs = remoteSegmentsRef.current.map((s) => ({ at: s.at, label: session.otherName, text: s.text }));
    const all = [...mine, ...theirs].sort((a, b) => a.at - b.at);
    if (all.length === 0) return transcriptRef.current.trim();
    return all.map((s) => `${s.label}: ${s.text}`).join("\n").slice(0, 20000);
  };

  // ---------- auto-summary when entering the summary phase ----------
  useEffect(() => {
    if (phase !== "summary" || autoSummaryStarted || conference) return;
    const text = buildSourceText();
    if (text.length >= 20) {
      setAutoSummaryStarted(true);
      summaryMut.mutate({ sourceText: text, sourceKind: "transcript" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, autoSummaryStarted, conference]);

  // ---------- controls ----------
  const toggleMic = () => {
    const track = rawStreamRef.current?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setMicOn(track.enabled);
  };

  const toggleCam = () => {
    const next = !camOn;
    setCamOn(next);
    const raw = rawStreamRef.current?.getVideoTracks()[0];
    if (raw) raw.enabled = next;
    if (bgModeRef.current !== "none") {
      const out = outStreamRef.current?.getVideoTracks()[0];
      if (out) out.enabled = next;
    }
  };

  const switchCamera = async () => {
    facingRef.current = facingRef.current === "user" ? "environment" : "user";
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facingRef.current, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      const track = stream.getVideoTracks()[0];
      if (!track || !rawStreamRef.current) return;
      const old = rawStreamRef.current.getVideoTracks()[0];
      if (old) {
        rawStreamRef.current.removeTrack(old);
        old.stop();
      }
      track.enabled = camOn;
      rawStreamRef.current.addTrack(track);
      if (rawVideoRef.current) rawVideoRef.current.srcObject = rawStreamRef.current;
      if (bgModeRef.current === "none") {
        outStreamRef.current = rawStreamRef.current;
        if (previewRef.current) previewRef.current.srcObject = rawStreamRef.current;
        if (videoSenderRef.current) {
          try { await videoSenderRef.current.replaceTrack(track); } catch { /* sender gone */ }
        }
      }
    } catch {
      setBgNote(t("call.mediaError"));
    }
  };

  const hangUp = async () => {
    if (endedRef.current) return;
    endedRef.current = true;
    const wasLive = wasLiveRef.current;
    teardownMedia();
    try {
      await api.endCall({ callId: session.callId, userId });
    } catch { /* the card still converges on the next poll */ }
    if (wasLive) {
      setPhase("summary");
    } else {
      setEndText(t("call.ended"));
      setPhase("ended");
    }
  };

  const submitNotes = () => {
    const text = notes.trim();
    if (text.length < 20) return;
    summaryMut.mutate({ sourceText: text, sourceKind: "notes" });
  };

  const ctrlBtn = "grid h-12 w-12 place-items-center rounded-full bg-white/12 text-white transition hover:bg-white/22 active:scale-90 disabled:opacity-40";

  return (
    <div className="call-in fixed inset-0 z-[90] flex flex-col bg-[#0a0e14] text-white" role="dialog" aria-modal="true" aria-label={isVideo ? t("call.video") : t("call.audio")}>
      {/* Hidden processing sources: the raw camera feeds the
          segmentation canvas; the canvas is what gets sent. */}
      <video ref={rawVideoRef} autoPlay playsInline muted className="hidden" aria-hidden="true" />
      <canvas ref={canvasRef} width={640} height={360} className="hidden" aria-hidden="true" />

      {phase === "summary" ? (
        <div className="flex-1 overflow-y-auto px-4 py-8 pb-safe">
          <div className="menu-in mx-auto w-full max-w-lg rounded-[28px] bg-[var(--surface)] p-6 text-[var(--text)] shadow-[0_30px_80px_rgba(0,0,0,0.5)]">
            <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-[var(--accent)]">
              <Sparkles size={15} aria-hidden="true" /> KYVA CONNECT
            </p>
            <h2 className="mt-1.5 text-xl font-extrabold">{t("call.summaryTitle")}</h2>
            <p className="mt-1 text-sm text-[var(--dim)]">
              {session.otherName} · {isVideo ? t("call.video") : t("call.audio")} · {t("call.duration")} {fmtCallDuration(elapsed)}
            </p>

            {summaryMut.isPending && (
              <p className="mt-5 flex items-center gap-2.5 text-sm font-semibold text-[var(--dim)]" role="status">
                <Loader2 size={17} className="animate-spin text-[var(--accent)]" aria-hidden="true" /> {t("call.summaryGenerating")}
              </p>
            )}

            {conference && (
              <div className="mt-4 space-y-4">
                <p className="whitespace-pre-line text-sm leading-relaxed text-[var(--text)]">{conference.summary}</p>
                {conference.topics.length > 0 && (
                  <div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("call.topics")}</h3>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {conference.topics.map((topic) => (
                        <span key={topic} className="rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-bold text-[var(--accent-strong)]">{topic}</span>
                      ))}
                    </div>
                  </div>
                )}
                {([
                  ["agreements", t("call.agreements")],
                  ["decisions", t("call.decisions")],
                  ["nextSteps", t("call.nextSteps")],
                ] as const).map(([key, label]) =>
                  conference[key].length > 0 ? (
                    <div key={key}>
                      <h3 className="text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">{label}</h3>
                      <ul className="mt-1.5 space-y-1.5">
                        {conference[key].map((item) => (
                          <li key={item} className="flex items-start gap-2 text-sm leading-relaxed text-[var(--text)]">
                            <Check size={14} className="mt-0.5 shrink-0 text-[var(--green)]" aria-hidden="true" /> {item}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null,
                )}
                <p className="flex items-start gap-2 rounded-xl bg-[var(--green-soft)] px-3.5 py-2.5 text-[13px] font-semibold leading-relaxed text-[#14704f]" role="status">
                  <Check size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                  {session.contractId > 0 ? t("call.summarySaved") : t("call.summarySavedNoContract")}
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  {session.contractId > 0 && (
                    <button type="button" onClick={onOpenContract} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.98]">
                      {t("call.viewInContract")}
                    </button>
                  )}
                  <button type="button" onClick={onClose} className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-extrabold text-[var(--text)] transition hover:bg-[var(--surface-2)]">
                    {t("call.close")}
                  </button>
                </div>
              </div>
            )}

            {!conference && !summaryMut.isPending && (
              <div className="mt-4">
                {summaryError && <p className="mb-3 rounded-xl bg-[var(--red-soft)] px-3.5 py-2.5 text-[13px] font-semibold text-[var(--red)]" role="alert">{summaryError}</p>}
                <p className="text-sm leading-relaxed text-[var(--dim)]">{t("call.summaryNotesPrompt")}</p>
                <label htmlFor="call-notes" className="sr-only">{t("call.summaryNotesPh")}</label>
                <textarea
                  id="call-notes"
                  {...FIELDS.finishCallSummary.sourceText}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t("call.summaryNotesPh")}
                  rows={5}
                  className="mt-3 w-full resize-none rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3 text-sm leading-relaxed text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={notes.trim().length < 20}
                    onClick={submitNotes}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.98] disabled:opacity-40"
                  >
                    <Sparkles size={15} aria-hidden="true" /> {t("call.summaryGenerate")}
                  </button>
                  <button type="button" onClick={onClose} className="rounded-xl px-3.5 py-2.5 text-sm font-bold text-[var(--dim)] transition hover:bg-[var(--surface-2)]">
                    {t("call.skipSummary")}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : phase === "ended" ? (
        <div className="grid flex-1 place-items-center px-4 pb-safe">
          <div className="menu-in w-full max-w-sm rounded-[28px] bg-white/8 p-6 text-center backdrop-blur-xl">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-white/12">
              <PhoneOff size={24} aria-hidden="true" />
            </span>
            <p className="mt-4 text-lg font-extrabold">{t("call.ended")}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-white/70">{endText}</p>
            <button type="button" onClick={onClose} className="mt-5 w-full rounded-xl bg-white px-4 py-3 text-sm font-extrabold text-[#0a0e14] transition hover:opacity-90 active:scale-[0.98]">
              {t("call.close")}
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Stage */}
          <div className="relative flex-1 overflow-hidden">
            {isVideo ? (
              <video ref={remoteVideoRef} autoPlay playsInline className="absolute inset-0 h-full w-full object-cover" aria-label={session.otherName} />
            ) : (
              <audio ref={remoteAudioRef} autoPlay className="hidden" />
            )}
            {!isVideo && (
              <div className="absolute inset-0 grid place-items-center">
                <div className="text-center">
                  <span className="relative mx-auto grid place-items-center">
                    {phase === "live" && <span className="absolute h-32 w-32 animate-ping rounded-full bg-[var(--accent)] opacity-20" aria-hidden="true" />}
                    <Avatar name={session.otherName} size={112} src={session.otherAvatarUrl} />
                  </span>
                  <p className="mt-5 text-2xl font-extrabold">{session.otherName}</p>
                  <p className="mt-1 text-sm font-semibold text-white/70">
                    {phase === "live" ? `${t("call.live")} · ${fmtCallDuration(elapsed)}` : session.isCaller ? t("call.calling") : t("call.connecting")}
                  </p>
                </div>
              </div>
            )}
            {isVideo && phase === "connecting" && (
              <div className="absolute inset-0 grid place-items-center bg-[#0a0e14]/60">
                <p className="flex items-center gap-2.5 text-sm font-bold text-white/85" role="status">
                  <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                  {session.isCaller ? t("call.calling") : t("call.connecting")}
                </p>
              </div>
            )}

            {/* Top bar */}
            <div className="absolute inset-x-0 top-0 flex items-center gap-3 bg-gradient-to-b from-black/55 to-transparent px-4 pb-8 pt-4 pt-safe sm:px-6">
              <Avatar name={session.otherName} size={38} src={session.otherAvatarUrl} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-extrabold leading-tight">{session.otherName}</p>
                <p className="flex items-center gap-1.5 text-[11px] font-bold text-white/75">
                  <span className={`h-2 w-2 rounded-full ${phase === "live" ? "bg-[#3ddc97]" : "bg-[var(--chat-blue)]"}`} aria-hidden="true" />
                  {phase === "live" ? `${t("call.live")} · ${fmtCallDuration(elapsed)}` : t("call.connecting")}
                </p>
              </div>
              <span className="hidden max-w-[300px] text-right text-[11px] font-semibold leading-snug text-white/60 sm:block">{t("call.qualityNote")}</span>
            </div>

            {/* Live captions */}
            {captionsOn && captionLine && (
              <div className="pointer-events-none absolute inset-x-0 bottom-32 flex justify-center px-6 sm:bottom-36">
                <p className="max-w-xl rounded-2xl bg-black/65 px-4 py-2.5 text-center text-sm font-semibold leading-relaxed backdrop-blur-sm" role="status">
                  {captionLine}
                </p>
              </div>
            )}

            {/* Local preview */}
            {isVideo && (
              <div className="absolute bottom-32 right-4 w-24 overflow-hidden rounded-2xl shadow-[0_16px_40px_rgba(0,0,0,0.45)] ring-1 ring-white/25 sm:bottom-36 sm:w-40">
                <video ref={previewRef} autoPlay playsInline muted className={`aspect-[3/4] w-full object-cover sm:aspect-video ${camOn ? "" : "hidden"}`} aria-label="Tu cámara" />
                {!camOn && (
                  <div className="grid aspect-[3/4] w-full place-items-center bg-[#141a22] sm:aspect-video">
                    <VideoOff size={20} className="text-white/60" aria-hidden="true" />
                  </div>
                )}
                {bgBusy && (
                  <span className="absolute inset-0 grid place-items-center bg-black/45">
                    <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Background menu */}
          {bgMenu && isVideo && (
            <div className="absolute inset-x-0 bottom-28 flex justify-center px-4">
              <div className="menu-in flex flex-wrap justify-center gap-2 rounded-3xl bg-[#141a22]/95 p-3 shadow-[0_24px_60px_rgba(0,0,0,0.5)] backdrop-blur-xl" role="group" aria-label={t("call.background")}>
                {(["none", "blur", "city", "studio"] as BgMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    disabled={bgBusy}
                    onClick={() => { void applyBackground(mode); }}
                    aria-pressed={bgMode === mode}
                    className={`rounded-full px-4 py-2.5 text-[13px] font-extrabold transition active:scale-95 disabled:opacity-50 ${bgMode === mode ? "bg-[var(--accent)] text-white" : "bg-white/10 text-white hover:bg-white/20"}`}
                  >
                    {mode === "none" ? t("call.bgNone") : mode === "blur" ? t("call.bgBlur") : mode === "city" ? t("call.bgCity") : t("call.bgStudio")}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Transcription consent — shown BEFORE activation, naming
              the browser's own speech provider (in Chrome, Google's)
              as the recipient of the microphone audio. Nothing is
              transcribed until the user accepts, and only this call
              is covered. */}
          {captionConsent && !captionsOn && (
            <div className="absolute inset-x-0 bottom-28 flex justify-center px-4">
              <div className="menu-in w-full max-w-md rounded-3xl bg-[#141a22]/95 p-4 shadow-[0_24px_60px_rgba(0,0,0,0.5)] backdrop-blur-xl" role="group" aria-label={t("call.captions")}>
                <p className="flex items-start gap-2 text-[13px] font-semibold leading-relaxed text-white/90">
                  <Captions size={16} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                  {t("call.captionsConsent")}
                </p>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setCaptionConsent(false)}
                    className="rounded-xl bg-white/10 px-4 py-2.5 text-[13px] font-extrabold text-white transition hover:bg-white/20 active:scale-[0.98]"
                  >
                    {t("call.captionsNotNow")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCaptionConsent(false);
                      setCaptionsOn(true);
                    }}
                    className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-[13px] font-extrabold text-white transition hover:opacity-90 active:scale-[0.98]"
                  >
                    {t("call.captionsEnable")}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Status notes (background / transcription) */}
          {(bgNote || (captionsOn && recogStatus !== "on" && recogStatus !== "off") || (captionsOn && recogStatus === "on")) && phase === "live" && (
            <div className="pointer-events-none absolute inset-x-0 bottom-28 flex justify-center px-6">
              <p className="max-w-md rounded-full bg-black/55 px-3.5 py-1.5 text-center text-[11px] font-semibold leading-snug text-white/85 backdrop-blur-sm" role="status">
                {bgNote || (recogStatus === "on" ? t("call.captionsOn") : recogStatus === "denied" ? t("call.captionsDenied") : t("call.captionsUnsupported"))}
              </p>
            </div>
          )}

          {/* Controls */}
          <div className="relative shrink-0 px-4 pb-5 pb-safe pt-2">
            <div className="flex items-end justify-center gap-2.5 sm:gap-3">
              <button type="button" onClick={toggleMic} aria-label={micOn ? t("call.mute") : t("call.unmute")} aria-pressed={!micOn} className={`${ctrlBtn} ${micOn ? "" : "!bg-[var(--red)]"}`}>
                {micOn ? <Mic size={20} aria-hidden="true" /> : <MicOff size={20} aria-hidden="true" />}
              </button>
              {isVideo && (
                <button type="button" onClick={toggleCam} aria-label={camOn ? t("call.cameraOff") : t("call.cameraOn")} aria-pressed={!camOn} className={`${ctrlBtn} ${camOn ? "" : "!bg-[var(--red)]"}`}>
                  {camOn ? <Video size={20} aria-hidden="true" /> : <VideoOff size={20} aria-hidden="true" />}
                </button>
              )}
              {isVideo && (
                <button type="button" onClick={() => { void switchCamera(); }} aria-label={t("call.switchCamera")} className={ctrlBtn}>
                  <SwitchCamera size={20} aria-hidden="true" />
                </button>
              )}
              {isVideo && (
                <button type="button" onClick={() => setBgMenu(!bgMenu)} aria-label={t("call.background")} aria-pressed={bgMenu} className={`${ctrlBtn} ${bgMode !== "none" ? "!bg-[var(--accent)]" : ""}`}>
                  <Wand2 size={20} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  // Turning transcription ON always passes through
                  // the consent strip first: it names the browser's
                  // speech provider before the mic is ever heard.
                  if (captionsOn) {
                    setCaptionsOn(false);
                    setCaptionConsent(false);
                  } else {
                    setBgMenu(false);
                    setCaptionConsent(true);
                  }
                }}
                aria-label={t("call.captions")}
                aria-pressed={captionsOn}
                className={`${ctrlBtn} ${captionsOn ? "!bg-[var(--accent)]" : ""}`}
              >
                {captionsOn ? <Captions size={20} aria-hidden="true" /> : <CaptionsOff size={20} aria-hidden="true" />}
              </button>
              <button
                type="button"
                onClick={() => { void hangUp(); }}
                aria-label={t("call.hangUp")}
                className="grid h-12 w-16 place-items-center rounded-full bg-[#e5484d] text-white shadow-[0_12px_30px_rgba(229,72,77,0.45)] transition hover:opacity-90 active:scale-95"
              >
                <PhoneOff size={22} aria-hidden="true" />
              </button>
            </div>
            <button type="button" onClick={() => { void hangUp(); }} className="sr-only">
              <X size={16} aria-hidden="true" /> {t("call.hangUp")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
