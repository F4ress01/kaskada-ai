import type { ChatMessage } from "../types";
import { touchExtras } from "./extras";

/** Udostępnianie rozmowy linkiem tylko do odczytu: w chmurze trafia czysty tekst (bez załączników i obrazów). */
export const MAX_SHARE_CHARS = 600_000;
const KEY = "kaskada_shares_v1";

export interface SharedMessage {
  role: "user" | "assistant";
  content: string;
  model?: string;
}

export interface SharePayload {
  v: 1;
  title: string;
  sharedAt: number;
  messages: SharedMessage[];
}

export function buildSharePayload(title: string, messages: ChatMessage[], now = Date.now()): { json: string; count: number } | { error: string } {
  const out: SharedMessage[] = [];
  for (const m of messages) {
    if (m.kind === "user" && m.content.trim()) out.push({ role: "user", content: m.content });
    else if (m.kind === "assistant" && m.content.trim()) out.push({ role: "assistant", content: m.content, model: m.meta?.modelName });
    else if (m.kind === "assistant-compare" && m.comparisons?.length) {
      const chosen = m.comparisons.find((c) => c.id === m.selectedCompareId && !c.error) ?? m.comparisons.find((c) => !c.error && c.content.trim());
      if (chosen) out.push({ role: "assistant", content: chosen.content, model: chosen.modelName });
    }
  }
  if (out.length === 0) return { error: "Ta rozmowa nie ma jeszcze treści do udostępnienia." };
  const json = JSON.stringify({ v: 1, title, sharedAt: now, messages: out } satisfies SharePayload);
  if (json.length > MAX_SHARE_CHARS) return { error: "Rozmowa jest za długa, żeby ją udostępnić linkiem (limit ok. 600 tys. znaków). Wyeksportuj ją jako stronę HTML." };
  return { json, count: out.length };
}

export function parseSharePayload(text: string): SharePayload | null {
  try {
    const d = JSON.parse(text) as Partial<SharePayload>;
    if (!d || d.v !== 1 || !Array.isArray(d.messages)) return null;
    const messages = d.messages.filter((m): m is SharedMessage => !!m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string");
    return { v: 1, title: String(d.title ?? "Rozmowa"), sharedAt: Number(d.sharedAt) || 0, messages };
  } catch {
    return null;
  }
}

export function newShareId(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(18));
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function shareUrl(id: string, origin: string, basePath: string): string {
  return `${origin}${basePath}#/s/${id}`;
}

/** Rozpoznaje adres typu #/s/<id>; zwraca id albo null. */
export function parseShareHash(hash: string): string | null {
  const m = /^#\/s\/([A-Za-z0-9_-]{20,64})$/.exec(hash);
  return m ? m[1] : null;
}

export function loadShares(): Record<string, string> {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "{}");
    return p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function rememberShare(threadId: string, shareId: string): void {
  const all = loadShares();
  all[threadId] = shareId;
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
    touchExtras();
  } catch {
    // ignore
  }
}

export function forgetShare(threadId: string): void {
  const all = loadShares();
  delete all[threadId];
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
    touchExtras();
  } catch {
    // ignore
  }
}
