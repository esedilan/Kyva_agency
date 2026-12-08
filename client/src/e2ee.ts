// KYVA CONNECT — end-to-end encryption, implemented on the client.
//
// How it works, honestly:
// - Each account generates an ECDH P-256 key pair ON THIS DEVICE. The
//   private key is stored only in this browser's localStorage and is
//   never sent anywhere; the public key (JWK JSON) is published to the
//   server through `publishChatKey`, which stores it verbatim.
// - For a conversation, the client combines its private key with the
//   other participant's public key (ECDH) and runs HKDF (salted with
//   the conversation id) to derive a per-conversation AES-GCM 256 key.
//   Only the two participants' devices can derive it: the server sees
//   public keys and ciphertext, never a usable key.
// - Message bodies are encrypted before `sendMessage` is called and
//   travel/store as `e2ee1:<iv>:<ciphertext>` (base64). The server
//   stores and returns them verbatim; decryption happens here.
// - Limits of this architecture, stated plainly: conversation METADATA
//   (who talks to whom, when, message counts) is not encrypted. Keys
//   live per device/browser, BUT the key pair is also kept as a backup
//   bundle wrapped with a key derived from the account password (see
//   below): signing in with the password on a new device restores the
//   same pair, so the full history stays readable and editable there.
//   Without a password sign-in (e.g. Google) a new device still gets a
//   fresh pair and older messages show the explicit placeholder
//   instead of failing silently; messages sent before this system
//   existed were stored as plain text and are shown as legacy messages.

import { bytesToBase64 } from "@hatch/space-sdk/client";
import { api } from "./api";

const PREFIX = "e2ee1:";
const STORE_PREFIX = "kyva-e2ee-v1-";

export function isEncryptedBody(body: string): boolean {
  return body.startsWith(PREFIX);
}

function b64encode(bytes: Uint8Array): string {
  return bytesToBase64(bytes);
}

function b64decode(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

type StoredKeys = { privJwk: JsonWebKey; pubJwk: JsonWebKey; pubString: string };

const keyCache = new Map<number, Promise<StoredKeys>>();

async function loadOrCreateKeys(userId: number): Promise<StoredKeys> {
  const storeKey = `${STORE_PREFIX}${userId}`;
  try {
    const raw = localStorage.getItem(storeKey);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredKeys;
      if (parsed.privJwk && parsed.pubJwk && parsed.pubString) return parsed;
    }
  } catch { /* fall through and generate */ }
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const privJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const pubJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const stored: StoredKeys = { privJwk, pubJwk, pubString: JSON.stringify(pubJwk) };
  try {
    localStorage.setItem(storeKey, JSON.stringify(stored));
  } catch { /* storage full/blocked: the in-memory cache still works this session */ }
  return stored;
}

function getKeys(userId: number): Promise<StoredKeys> {
  let p = keyCache.get(userId);
  if (!p) {
    p = loadOrCreateKeys(userId);
    keyCache.set(userId, p);
  }
  return p;
}

/**
 * Makes sure this device has a key pair and that its public key is the
 * one the server holds for the account. Called when a session starts
 * and when the chat opens, so partners can encrypt to this user.
 */
export async function ensureChatKeys(userId: number): Promise<string> {
  const keys = await getKeys(userId);
  try {
    const status = await api.chatKeyStatus({ userId });
    if (status.publicKey !== keys.pubString) {
      await api.publishChatKey({ userId, publicKey: keys.pubString });
    }
  } catch { /* offline or rejected: retried on the next chat open */ }
  return keys.pubString;
}

async function importPrivate(privJwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey("jwk", privJwk, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
}

async function importPublic(pubString: string): Promise<CryptoKey | null> {
  try {
    const jwk = JSON.parse(pubString) as JsonWebKey;
    return await crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, false, []);
  } catch {
    return null;
  }
}

/**
 * Derives the per-conversation AES-GCM key from my private key and the
 * other participant's public key. Returns null when the other side has
 * not published a key yet — in that state nothing may be sent, so no
 * message ever travels unencrypted.
 */
export async function deriveConversationKey(
  userId: number,
  peerPublicKey: string,
  conversationId: number,
): Promise<CryptoKey | null> {
  if (!peerPublicKey) return null;
  const peer = await importPublic(peerPublicKey);
  if (!peer) return null;
  const keys = await getKeys(userId);
  const priv = await importPrivate(keys.privJwk);
  const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, priv, 256);
  const hkdf = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode(`kyva-conv-${conversationId}`),
      info: new TextEncoder().encode("kyva-connect-e2ee-v1"),
    },
    hkdf,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

// ---------- Cross-device key backup (password-wrapped) ----------
// The owner asked for full history + editing on a NEW device. Pure
// per-device keys cannot do that, so the key pair is ALSO kept as a
// backup bundle encrypted with a key derived from the account
// password (PBKDF2-HMAC-SHA-256, 150k rounds, random salt) under
// AES-GCM. The server stores only that ciphertext bundle: without the
// password nobody — server included — can unwrap the private key.
// Signing in with the password on a new device restores the SAME key
// pair, so the whole history decrypts and own messages stay editable.
// Accounts that sign in with Google have no password on this device,
// so they keep the per-device behavior until they set one.

const BACKUP_PREFIX = "kyva-key-backup-v1:";

async function deriveWrapKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: 150_000 },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function wrapKeys(password: string, keys: StoredKeys): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapKey = await deriveWrapKey(password, salt);
  const plain = new TextEncoder().encode(JSON.stringify({ privJwk: keys.privJwk, pubJwk: keys.pubJwk }));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, wrapKey, plain);
  return `${BACKUP_PREFIX}${b64encode(salt)}:${b64encode(iv)}:${b64encode(new Uint8Array(ct))}`;
}

async function unwrapKeys(password: string, bundle: string): Promise<StoredKeys | null> {
  try {
    if (!bundle.startsWith(BACKUP_PREFIX)) return null;
    const [saltB64, ivB64, ctB64] = bundle.slice(BACKUP_PREFIX.length).split(":");
    if (!saltB64 || !ivB64 || !ctB64) return null;
    const wrapKey = await deriveWrapKey(password, b64decode(saltB64));
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64decode(ivB64) as BufferSource },
      wrapKey,
      b64decode(ctB64) as BufferSource,
    );
    const parsed = JSON.parse(new TextDecoder().decode(pt)) as { privJwk: JsonWebKey; pubJwk: JsonWebKey };
    if (!parsed.privJwk || !parsed.pubJwk) return null;
    return { privJwk: parsed.privJwk, pubJwk: parsed.pubJwk, pubString: JSON.stringify(parsed.pubJwk) };
  } catch {
    return null; // wrong password or corrupt bundle: keep local keys
  }
}

/**
 * Reconciles this device's key pair with the server-held backup after
 * a password sign-in:
 * - Backup exists → restore it here (same key pair on every device).
 * - No backup yet → wrap THIS device's pair and upload it, so the next
 *   device can restore it.
 * Best-effort: any failure leaves the local keys untouched.
 */
export async function syncChatKeyBackup(userId: number, password: string): Promise<void> {
  if (!password) return;
  try {
    const { backup } = await api.getChatKeyBackup({ userId });
    if (backup) {
      const restored = await unwrapKeys(password, backup);
      if (restored) {
        if (restored.pubString !== (await getKeys(userId)).pubString) {
          try { localStorage.setItem(`${STORE_PREFIX}${userId}`, JSON.stringify(restored)); } catch { /* cache below still applies */ }
          keyCache.set(userId, Promise.resolve(restored));
          await api.publishChatKey({ userId, publicKey: restored.pubString }).catch(() => { /* retried on chat open */ });
        }
        return;
      }
      // Backup exists but this password cannot open it (password was
      // changed elsewhere): re-wrap the current pair with the new
      // password so future devices can restore again.
    }
    const keys = await getKeys(userId);
    const bundle = await wrapKeys(password, keys);
    await api.saveChatKeyBackup({ userId, backup: bundle });
  } catch { /* offline or rejected: retried at the next password sign-in */ }
}

/** Re-wraps the backup after a password change (best-effort). */
export async function rewrapChatKeyBackup(userId: number, newPassword: string): Promise<void> {
  try {
    const keys = await getKeys(userId);
    const bundle = await wrapKeys(newPassword, keys);
    await api.saveChatKeyBackup({ userId, backup: bundle });
  } catch { /* the next password sign-in re-wraps instead */ }
}

export async function encryptBody(key: CryptoKey, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plain),
  );
  return `${PREFIX}${b64encode(iv)}:${b64encode(new Uint8Array(ct))}`;
}

/** Decrypts an `e2ee1:` body; returns null when this device cannot. */
export async function decryptBody(key: CryptoKey, stored: string): Promise<string | null> {
  try {
    const rest = stored.slice(PREFIX.length);
    const [ivB64, ctB64] = rest.split(":");
    if (!ivB64 || !ctB64) return null;
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64decode(ivB64) as BufferSource },
      key,
      b64decode(ctB64) as BufferSource,
    );
    return new TextDecoder().decode(pt);
  } catch {
    return null;
  }
}
