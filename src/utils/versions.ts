import { touchExtras } from "./extras";
import type { MessageMeta } from "../types";

/**
 * Warianty odpowiedzi: po „Ponów innym modelem” poprzednia odpowiedź nie ginie, tylko trafia tutaj.
 * Wiadomość w rozmowie zawsze zawiera wariant aktualnie wybrany; pozostałe leżą lokalnie pod jej identyfikatorem.
 */
const KEY = "kaskada_variants_v1";
const MAX_PER_MESSAGE = 6;
const MAX_MESSAGES = 150;

export interface Variant {
  content: string;
  meta?: MessageMeta;
}

type Store = Record<string, Variant[]>;

function read(): Store {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || "{}");
    return parsed && typeof parsed === "object" ? (parsed as Store) : {};
  } catch {
    return {};
  }
}

function write(store: Store): void {
  try {
    const ids = Object.keys(store);
    if (ids.length > MAX_MESSAGES) ids.slice(0, ids.length - MAX_MESSAGES).forEach((id) => delete store[id]);
    localStorage.setItem(KEY, JSON.stringify(store));
    touchExtras();
  } catch {
    // brak miejsca — warianty są dodatkiem, nie blokujemy pracy
  }
}

export function loadOthers(messageId: string): Variant[] {
  const list = read()[messageId];
  return Array.isArray(list) ? list : [];
}

export function pushVariant(messageId: string, variant: Variant): void {
  if (!variant.content.trim()) return;
  const store = read();
  const list = store[messageId] ?? [];
  if (list.some((v) => v.content === variant.content)) return;
  store[messageId] = [...list, variant].slice(-MAX_PER_MESSAGE);
  write(store);
}

/** Przełącza na następny (dir = 1) lub poprzedni (dir = -1) wariant; zwraca nowy aktualny wariant albo null. */
export function cycleVariant(messageId: string, current: Variant, dir: 1 | -1): Variant | null {
  const store = read();
  const list = [...(store[messageId] ?? [])];
  if (list.length === 0) return null;
  let next: Variant;
  if (dir === 1) {
    next = list.shift()!;
    list.push(current);
  } else {
    next = list.pop()!;
    list.unshift(current);
  }
  store[messageId] = list;
  write(store);
  return next;
}

export function removeVariants(messageId: string): void {
  const store = read();
  if (store[messageId]) {
    delete store[messageId];
    write(store);
  }
}
