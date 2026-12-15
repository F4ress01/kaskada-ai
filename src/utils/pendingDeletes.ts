import { openLocal, sealLocal } from "./crypto";

/** Usunięte wiadomości, których chmura jeszcze nie potwierdziła (przetrwa odświeżenie strony). */
const STORAGE = "cascade_pending_deletes_v1";

function load(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(STORAGE);
    if (!raw) return {};
    const decrypted = openLocal(raw, STORAGE);
    return decrypted ? (JSON.parse(decrypted) as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

function save(data: Record<string, string[]>): void {
  if (Object.keys(data).length === 0) {
    localStorage.removeItem(STORAGE);
    return;
  }
  localStorage.setItem(STORAGE, sealLocal(JSON.stringify(data), STORAGE));
}

export function addPendingDeletes(threadId: string, ids: string[]): string[] {
  const all = load();
  const merged = [...new Set([...(all[threadId] ?? []), ...ids])];
  if (merged.length) save({ ...all, [threadId]: merged });
  return merged;
}

export function clearPendingDeletes(threadId: string, ids: string[]): void {
  const all = load();
  const left = (all[threadId] ?? []).filter((id) => !ids.includes(id));
  if (left.length) all[threadId] = left;
  else delete all[threadId];
  save(all);
}

export function withoutPendingDeletes<T extends { id: string }>(threadId: string, messages: T[]): T[] {
  const pending = new Set(load()[threadId] ?? []);
  return messages.filter((m) => !pending.has(m.id));
}
