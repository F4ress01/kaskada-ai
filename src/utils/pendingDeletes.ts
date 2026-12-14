/** Usunięte wiadomości, których chmura jeszcze nie potwierdziła (przetrwa odświeżenie strony). */
const STORAGE = "cascade_pending_deletes_v1";

function load(): Record<string, string[]> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE) || "{}") as Record<string, string[]>;
  } catch {
    return {};
  }
}

export function addPendingDeletes(threadId: string, ids: string[]): string[] {
  const all = load();
  const merged = [...new Set([...(all[threadId] ?? []), ...ids])];
  if (merged.length) localStorage.setItem(STORAGE, JSON.stringify({ ...all, [threadId]: merged }));
  return merged;
}

export function clearPendingDeletes(threadId: string, ids: string[]): void {
  const all = load();
  const left = (all[threadId] ?? []).filter((id) => !ids.includes(id));
  if (left.length) all[threadId] = left;
  else delete all[threadId];
  localStorage.setItem(STORAGE, JSON.stringify(all));
}

export function withoutPendingDeletes<T extends { id: string }>(threadId: string, messages: T[]): T[] {
  const pending = new Set(load()[threadId] ?? []);
  return messages.filter((m) => !pending.has(m.id));
}
