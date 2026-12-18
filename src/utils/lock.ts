import { base64UrlToBytes, bytesToBase64Url, DEVICE_KEY_STORAGE_NAME, exportDeviceMasterKey, setSessionMasterKey, WRAPPED_KEY_STORAGE_NAME } from "./crypto";

/**
 * Opcjonalna ochrona danych lokalnych hasłem: klucz urządzenia (którym szyfrowane są klucze API, rozmowy itd.)
 * jest opakowany kluczem z hasła (PBKDF2-SHA256, 250 tys. iteracji, AES-GCM) i nie leży już w localStorage jawnie.
 * Po odświeżeniu karty trzeba podać hasło. Zapomnianego hasła nie da się odzyskać — zostaje wyczyszczenie danych.
 */
const ITERATIONS = 250_000;
const CHECK = "kaskada-unlock-ok";

interface Wrapped {
  v: 1;
  salt: string;
  iv: string;
  ct: string;
}

function store(storage?: Storage | null): Storage | null {
  if (storage !== undefined) return storage;
  return typeof localStorage !== "undefined" ? localStorage : null;
}

async function derive(pass: string, salt: Uint8Array): Promise<CryptoKey> {
  const subtle = globalThis.crypto.subtle;
  const base = await subtle.importKey("raw", new TextEncoder().encode(pass.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: ITERATIONS, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

function readWrapped(s: Storage | null): Wrapped | null {
  try {
    const raw = s?.getItem(WRAPPED_KEY_STORAGE_NAME);
    return raw ? (JSON.parse(raw) as Wrapped) : null;
  } catch {
    return null;
  }
}

export function isPasswordProtected(storage?: Storage | null): boolean {
  return readWrapped(store(storage)) !== null;
}

let unlocked = false;
export function isUnlocked(): boolean {
  return unlocked;
}

export function validatePassphrase(pass: string): string | null {
  if (pass.length < 8) return "Hasło musi mieć co najmniej 8 znaków.";
  return null;
}

/** Włącza ochronę: opakowuje bieżący klucz urządzenia hasłem i usuwa jawny klucz z localStorage. */
export async function enablePassword(pass: string, storage?: Storage | null): Promise<void> {
  const s = store(storage);
  if (!s) throw new Error("Brak dostępu do pamięci przeglądarki.");
  const err = validatePassphrase(pass);
  if (err) throw new Error(err);
  const master = exportDeviceMasterKey(s);
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await derive(pass, salt);
  const payload = new TextEncoder().encode(`${CHECK}:${bytesToBase64Url(master)}`);
  const ct = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, payload));
  const wrapped: Wrapped = { v: 1, salt: bytesToBase64Url(salt), iv: bytesToBase64Url(iv), ct: bytesToBase64Url(ct) };
  s.setItem(WRAPPED_KEY_STORAGE_NAME, JSON.stringify(wrapped));
  s.removeItem(DEVICE_KEY_STORAGE_NAME);
  setSessionMasterKey(master);
  unlocked = true;
}

/** Odblokowuje danymi z hasła. Zwraca false przy złym haśle. */
export async function unlockWithPassword(pass: string, storage?: Storage | null): Promise<boolean> {
  const w = readWrapped(store(storage));
  if (!w) return true;
  try {
    const key = await derive(pass, base64UrlToBytes(w.salt));
    const plain = new TextDecoder().decode(
      await globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv: base64UrlToBytes(w.iv) as BufferSource }, key, base64UrlToBytes(w.ct) as BufferSource)
    );
    if (!plain.startsWith(`${CHECK}:`)) return false;
    const master = base64UrlToBytes(plain.slice(CHECK.length + 1));
    if (master.length !== 32) return false;
    setSessionMasterKey(master);
    unlocked = true;
    return true;
  } catch {
    return false;
  }
}

/** Wyłącza ochronę (wymaga już odblokowanej sesji): przywraca jawny klucz urządzenia. */
export function disablePassword(storage?: Storage | null): void {
  const s = store(storage);
  if (!s) return;
  const master = exportDeviceMasterKey(s);
  s.setItem(DEVICE_KEY_STORAGE_NAME, bytesToBase64Url(master));
  s.removeItem(WRAPPED_KEY_STORAGE_NAME);
  setSessionMasterKey(null);
}
