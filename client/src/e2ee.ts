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
//   (who talks to whom, when, message counts) is not encrypted; keys
//   live per device/browser, so opening KYVA on a new device creates a
//   new key pair and messages encrypted for the old key cannot be read
//   there (the UI says so instead of failing silently); messages sent
//   before this system existed were stored as plain text and are shown
//   as legacy messages.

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
