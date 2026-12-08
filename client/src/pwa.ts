// KYVA PWA — installability + Web Push on the client.
//
// The service worker (public/sw.js, copied to the bundle root by
// client/build.mjs) gives KYVA its offline shell and receives the
// push events the server sends for KYVA CONNECT messages, proposals,
// payments and contracts. This module owns everything the page side
// needs: SW registration, the deferred install prompt, and the push
// subscription flow (permission → VAPID key from the server →
// pushManager.subscribe → subscription stored server-side).

import { api } from "./api";
import type { Route } from "./types";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferredInstall: BeforeInstallPromptEvent | null = null;
const installListeners = new Set<() => void>();

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    // Keep Chrome's mini-infobar away: KYVA offers the install from
    // its own card, in context, when the user is ready.
    e.preventDefault();
    deferredInstall = e as BeforeInstallPromptEvent;
    installListeners.forEach((fn) => fn());
  });
  window.addEventListener("appinstalled", () => {
    deferredInstall = null;
    installListeners.forEach((fn) => fn());
  });
}

export function onInstallAvailabilityChange(fn: () => void): () => void {
  installListeners.add(fn);
  return () => {
    installListeners.delete(fn);
  };
}

export function isStandalone(): boolean {
  try {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  } catch {
    return false;
  }
}

export function canInstall(): boolean {
  return deferredInstall !== null && !isStandalone();
}

export async function promptInstall(): Promise<boolean> {
  if (!deferredInstall) return false;
  await deferredInstall.prompt();
  const choice = await deferredInstall.userChoice;
  if (choice.outcome === "accepted") deferredInstall = null;
  installListeners.forEach((fn) => fn());
  return choice.outcome === "accepted";
}

export function isIOS(): boolean {
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent);
}

export function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator)) return;
  const register = () => {
    // Relative on purpose: the worker sits next to the app shell both
    // on the public deployment (site root) and inside the Muse shell
    // (the artifact's own path), and its scope follows that folder.
    navigator.serviceWorker.register("sw.js").catch(() => {
      /* the app works without the worker; install/push just stay off */
    });
  };
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

// ---------- Web Push ----------

export type PushState = "unsupported" | "denied" | "on" | "off";

export function pushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return window.btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function subKey(sub: PushSubscription, name: "p256dh" | "auth"): string {
  const buf = sub.getKey(name);
  if (!buf) return "";
  return bytesToBase64Url(new Uint8Array(buf));
}

/** The active registration, or null when this host serves no service
 * worker (the Muse shell build ships without sw.js — see
 * client/build.mjs): `serviceWorker.ready` would wait forever there,
 * so it races a short timeout and push honestly reports itself
 * unavailable instead of hanging. */
async function readyRegistration(timeoutMs = 4000): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  try {
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
    return (await Promise.race([navigator.serviceWorker.ready, timeout])) as ServiceWorkerRegistration | null;
  } catch {
    return null;
  }
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await readyRegistration();
  if (!reg) return null;
  return reg.pushManager.getSubscription();
}

export async function getPushState(userId: number): Promise<{ state: PushState; devices: number }> {
  if (!pushSupported()) return { state: "unsupported", devices: 0 };
  if (!(await readyRegistration())) return { state: "unsupported", devices: 0 };
  if (Notification.permission === "denied") return { state: "denied", devices: 0 };
  const sub = await currentSubscription();
  let devices = 0;
  try {
    devices = (await api.getPushStatus({ userId })).devices;
  } catch {
    devices = sub ? 1 : 0;
  }
  return { state: sub ? "on" : "off", devices };
}

/** Full opt-in flow: permission → server VAPID key → subscribe → store. */
export async function enablePush(userId: number): Promise<void> {
  if (!pushSupported()) throw new Error("unsupported");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("denied");
  const reg = await readyRegistration();
  if (!reg) throw new Error("unsupported");
  const { publicKey } = await api.getPushConfig({});
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    // A subscription made under an older VAPID key would silently
    // stop working: compare the key it was created with against the
    // server's current one and re-subscribe when they differ.
    const keyBuf = sub.options.applicationServerKey;
    const usedKey = keyBuf instanceof ArrayBuffer ? bytesToBase64Url(new Uint8Array(keyBuf)) : "";
    if (usedKey && usedKey !== publicKey) {
      await sub.unsubscribe().catch(() => false);
      sub = null;
    }
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }
  const p256dh = subKey(sub, "p256dh");
  const auth = subKey(sub, "auth");
  if (!p256dh || !auth) throw new Error("unsupported");
  await api.subscribePush({
    userId,
    endpoint: sub.endpoint,
    p256dh,
    auth,
    userAgent: window.navigator.userAgent.slice(0, 300),
  });
}

/** Silent refresh for returning users who already granted permission:
 * keeps the server-side subscription in step with this device. */
export async function ensurePushSubscription(userId: number): Promise<void> {
  try {
    if (!pushSupported() || Notification.permission !== "granted") return;
    await enablePush(userId);
  } catch {
    /* push stays as-is; the account card can retry explicitly */
  }
}

export async function disablePush(userId: number): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  const endpoint = sub.endpoint;
  await sub.unsubscribe().catch(() => false);
  await api.unsubscribePush({ userId, endpoint }).catch(() => { /* already gone */ });
}

// ---------- Push deep links ----------
// The worker opens `?open=<screen>` (or posts the same value to an
// already-open window); the shell maps it to a real route here so the
// mapping lives in exactly one place.

export function routeForOpen(open: string): Route | null {
  switch (open) {
    case "chat":
      return { name: "chat" };
    case "contracts":
      return { name: "contracts" };
    case "wallet":
      return { name: "wallet" };
    case "bookings":
      return { name: "bookings" };
    case "verification":
      return { name: "verification" };
    case "membership":
      return { name: "membership" };
    case "billing":
      return { name: "billing" };
    case "notifications":
      return { name: "notifications" };
    default:
      return null;
  }
}
