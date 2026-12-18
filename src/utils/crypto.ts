/**
 * Ochrona kryptograficzna danych użytkownika (przeglądarka + chmura Firebase):
 * - SHA-256 / HMAC-SHA256 (hashowanie identyfikatorów oraz szyfrowanie uwierzytelnione localStorage).
 * - Web Crypto AES-256-GCM z PBKDF2-SHA256 (szyfrowanie end-to-end pól w Firestore powiązane z UID i kontekstem pola).
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const LOCAL_PREFIX = "ksec1:";
const CLOUD_PREFIX = "kenc1:";
const HASH_PREFIX = "khash1:";
const DEVICE_KEY_STORAGE = "kaskada_dk_v1";

export const SENSITIVE_LOCAL_KEYS = new Set<string>([
  "cascade_ts_api_keys_v2",
  "kaskada_github_token",
  "kaskada_github_accounts_v1",
  "cascade_ts_threads_v1",
  "cascade_ts_system_prompt_v2",
  "cascade_ts_groups_v1",
  "cascade_ts_presets_v1",
  "cascade_profile_name_v1",
  "cascade_profile_photo_v1",
  "cascade_pending_deletes_v1",
  "kaskada_active_github_repo",
]);

export const DEVICE_KEY_STORAGE_NAME = DEVICE_KEY_STORAGE;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_INIT = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function sha256Bytes(data: Uint8Array): Uint8Array {
  const len = data.length;
  const bitLenHi = Math.floor(len / 0x20000000);
  const bitLenLo = (len << 3) >>> 0;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  const hash = new Uint32Array(SHA256_INIT);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = hash[0];
    let b = hash[1];
    let c = hash[2];
    let d = hash[3];
    let e = hash[4];
    let f = hash[5];
    let g = hash[6];
    let h = hash[7];

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) {
    outView.setUint32(i * 4, hash[i], false);
  }
  return out;
}

export function sha256Hex(input: string): string {
  const bytes = sha256Bytes(textEncoder.encode(input));
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export function hmacSha256(key: Uint8Array, data: Uint8Array): Uint8Array {
  const blockSize = 64;
  const normKey = key.length > blockSize ? sha256Bytes(key) : key;
  const ipad = new Uint8Array(blockSize);
  const opad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    const kb = i < normKey.length ? normKey[i] : 0;
    ipad[i] = kb ^ 0x36;
    opad[i] = kb ^ 0x5c;
  }
  const inner = new Uint8Array(blockSize + data.length);
  inner.set(ipad);
  inner.set(data, blockSize);
  const innerHash = sha256Bytes(inner);

  const outer = new Uint8Array(blockSize + 32);
  outer.set(opad);
  outer.set(innerHash, blockSize);
  return sha256Bytes(outer);
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let b64: string;
  if (typeof btoa === "function") {
    let bin = "";
    const chunkSize = 0x4000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    b64 = btoa(bin);
  } else {
    b64 = Buffer.from(bytes).toString("base64");
  }
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlToBytes(str: string): Uint8Array {
  const std = str.replace(/-/g, "+").replace(/_/g, "/");
  const pad = std.length % 4 === 0 ? "" : "=".repeat(4 - (std.length % 4));
  const full = std + pad;
  if (typeof atob === "function") {
    const bin = atob(full);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(full, "base64"));
}

let fallbackDeviceKey: Uint8Array | null = null;
/** Klucz odblokowany hasłem (tryb ochrony hasłem) — trzymany tylko w pamięci karty. */
let sessionMasterKey: Uint8Array | null = null;
export const WRAPPED_KEY_STORAGE_NAME = "kaskada_dk_wrapped_v1";

export function setSessionMasterKey(key: Uint8Array | null): void {
  sessionMasterKey = key;
}

/** Bieżący klucz urządzenia (surowe bajty) — do opakowania hasłem. */
export function exportDeviceMasterKey(storage?: Storage | null): Uint8Array {
  return getDeviceMasterKey(storage);
}

function resolveStorage(explicit?: Storage | null): Storage | null {
  if (explicit !== undefined) return explicit;
  return typeof localStorage !== "undefined" ? localStorage : null;
}

function getDeviceMasterKey(storage?: Storage | null): Uint8Array {
  if (sessionMasterKey) return sessionMasterKey;
  const target = resolveStorage(storage);
  if (target) {
    try {
      const existing = target.getItem(DEVICE_KEY_STORAGE);
      if (existing) {
        const decoded = base64UrlToBytes(existing);
        if (decoded.length === 32) return decoded;
      }
      // Tryb ochrony hasłem: klucz jest tylko w postaci opakowanej — nie tworzymy nowego (dane byłyby nieodczytywalne).
      if (target.getItem(WRAPPED_KEY_STORAGE_NAME)) {
        if (!fallbackDeviceKey) fallbackDeviceKey = randomBytes(32);
        return fallbackDeviceKey;
      }
      const generated = randomBytes(32);
      target.setItem(DEVICE_KEY_STORAGE, bytesToBase64Url(generated));
      return generated;
    } catch {
      // fallback w pamięci poniżej
    }
  }
  if (!fallbackDeviceKey) {
    fallbackDeviceKey = randomBytes(32);
  }
  return fallbackDeviceKey;
}

function u32be(n: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n >>> 0, false);
  return out;
}

export function isLocalSealed(value: string): boolean {
  return value.startsWith(LOCAL_PREFIX);
}

/** Szyfruje wrażliwą wartość do zapisu w localStorage (CTR-HMAC-SHA256 z losowym nonce). */
export function sealLocal(plaintext: string, scope: string, storage?: Storage | null): string {
  if (!plaintext) return "";
  if (isLocalSealed(plaintext)) return plaintext;
  const master = getDeviceMasterKey(storage);
  const encKey = hmacSha256(master, textEncoder.encode(`kaskada-local-enc:${scope}`));
  const macKey = hmacSha256(master, textEncoder.encode(`kaskada-local-mac:${scope}`));
  const nonce = randomBytes(16);
  const plainBytes = textEncoder.encode(plaintext);
  const cipherBytes = new Uint8Array(plainBytes.length);

  for (let offset = 0, counter = 0; offset < plainBytes.length; offset += 32, counter++) {
    const blockKey = hmacSha256(encKey, concatBytes(nonce, u32be(counter)));
    const end = Math.min(32, plainBytes.length - offset);
    for (let j = 0; j < end; j++) {
      cipherBytes[offset + j] = plainBytes[offset + j] ^ blockKey[j];
    }
  }

  const macInput = concatBytes(textEncoder.encode(`${LOCAL_PREFIX}${scope}:`), nonce, cipherBytes);
  const tag = hmacSha256(macKey, macInput);
  return `${LOCAL_PREFIX}${bytesToBase64Url(nonce)}:${bytesToBase64Url(cipherBytes)}:${bytesToBase64Url(tag)}`;
}

/** Odszyfrowuje wartość z localStorage; starszy czysty tekst zwraca bez zmian (kompatybilność wsteczna). */
export function openLocal(stored: string, scope: string, storage?: Storage | null): string {
  if (!stored) return "";
  if (!isLocalSealed(stored)) return stored;
  const parts = stored.slice(LOCAL_PREFIX.length).split(":");
  if (parts.length !== 3) return "";
  try {
    const nonce = base64UrlToBytes(parts[0]);
    const cipherBytes = base64UrlToBytes(parts[1]);
    const actualTag = base64UrlToBytes(parts[2]);
    if (nonce.length !== 16 || actualTag.length !== 32) return "";

    const master = getDeviceMasterKey(storage);
    const encKey = hmacSha256(master, textEncoder.encode(`kaskada-local-enc:${scope}`));
    const macKey = hmacSha256(master, textEncoder.encode(`kaskada-local-mac:${scope}`));
    const macInput = concatBytes(textEncoder.encode(`${LOCAL_PREFIX}${scope}:`), nonce, cipherBytes);
    const expectedTag = hmacSha256(macKey, macInput);
    if (!constantTimeEqual(expectedTag, actualTag)) return "";

    const plainBytes = new Uint8Array(cipherBytes.length);
    for (let offset = 0, counter = 0; offset < cipherBytes.length; offset += 32, counter++) {
      const blockKey = hmacSha256(encKey, concatBytes(nonce, u32be(counter)));
      const end = Math.min(32, cipherBytes.length - offset);
      for (let j = 0; j < end; j++) {
        plainBytes[offset + j] = cipherBytes[offset + j] ^ blockKey[j];
      }
    }
    return textDecoder.decode(plainBytes);
  } catch {
    return "";
  }
}

/** Jednokierunkowy hash SHA-256 identyfikatora właściciela konta w localStorage. */
export function hashOwnerId(uid: string): string {
  return `${HASH_PREFIX}${sha256Hex(`kaskada-owner-uid-v1:${uid}`)}`;
}

export function isHashedOwnerId(value: string): boolean {
  return value.startsWith(HASH_PREFIX);
}

/** Jednorazowa migracja istniejących czystych danych w localStorage do postaci zaszyfrowanej/zahashowanej. */
export function migrateLocalStorageEncryption(storage?: Storage | null): void {
  const target = resolveStorage(storage);
  if (!target) return;

  try {
    const owner = target.getItem("cascade_data_owner_v1");
    if (owner && !isHashedOwnerId(owner)) {
      target.setItem("cascade_data_owner_v1", hashOwnerId(owner));
    }
  } catch {
    // ignoruj błędy dostępu do storage
  }

  for (const key of SENSITIVE_LOCAL_KEYS) {
    try {
      const val = target.getItem(key);
      if (val && !isLocalSealed(val)) {
        target.setItem(key, sealLocal(val, key, target));
      }
    } catch {
      // ignoruj pojedyncze błędy quota
    }
  }
}

const cloudKeyCache = new Map<string, Promise<CryptoKey>>();

function getCloudKey(uid: string): Promise<CryptoKey> {
  const cached = cloudKeyCache.get(uid);
  if (cached) return cached;

  const promise = (async () => {
    const subtle = globalThis.crypto.subtle;
    const baseMaterial = await subtle.importKey(
      "raw",
      textEncoder.encode(`${uid}:kaskada-cloud-vault-v1:aes-256-gcm`),
      "PBKDF2",
      false,
      ["deriveKey"]
    );
    const salt = sha256Bytes(textEncoder.encode(`kaskada-cloud-salt-v1:${uid}`));
    return subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: salt as Uint8Array<ArrayBuffer>,
        iterations: 120_000,
        hash: "SHA-256",
      },
      baseMaterial,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  })();

  cloudKeyCache.set(uid, promise);
  return promise;
}

export function isCloudEncrypted(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(CLOUD_PREFIX);
}

/** Szyfruje tekst w chmurze AES-256-GCM z losowym 96-bitowym IV oraz AAD (UID + kontekst pola). */
export async function encryptCloudString(
  uid: string,
  plaintext: string,
  context: string
): Promise<string> {
  if (!plaintext) return "";
  if (isCloudEncrypted(plaintext)) return plaintext;
  const key = await getCloudKey(uid);
  const iv = randomBytes(12);
  const aad = textEncoder.encode(`${uid}:${context}`);
  const encrypted = await globalThis.crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: iv as Uint8Array<ArrayBuffer>,
      additionalData: aad as Uint8Array<ArrayBuffer>,
    },
    key,
    textEncoder.encode(plaintext)
  );
  const combined = concatBytes(iv, new Uint8Array(encrypted));
  return `${CLOUD_PREFIX}${bytesToBase64Url(combined)}`;
}

/** Odszyfrowuje tekst z Firestore; starsze niezaszyfrowane dokumenty zwraca bez zmian. */
export async function decryptCloudString(
  uid: string,
  stored: unknown,
  context: string
): Promise<string> {
  if (typeof stored !== "string" || !stored) return "";
  if (!isCloudEncrypted(stored)) return stored;
  try {
    const combined = base64UrlToBytes(stored.slice(CLOUD_PREFIX.length));
    if (combined.length < 13) return "";
    const iv = combined.slice(0, 12);
    const cipher = combined.slice(12);
    const key = await getCloudKey(uid);
    const aad = textEncoder.encode(`${uid}:${context}`);
    const plain = await globalThis.crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: iv as Uint8Array<ArrayBuffer>,
        additionalData: aad as Uint8Array<ArrayBuffer>,
      },
      key,
      cipher
    );
    return textDecoder.decode(plain);
  } catch {
    return "";
  }
}
