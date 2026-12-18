import type { ChatMessage, ChatThread } from "../types";

/** Rozpoznaje eksport pojedynczej rozmowy (menu „Eksport → JSON"): {id, title, messages}. Zwraca null dla innych plików. */
export function parseThreadExport(text: string): ChatThread | null {
  try {
    const d = JSON.parse(text) as { id?: unknown; title?: unknown; messages?: unknown; format?: unknown };
    if (!d || d.format === "kaskada-backup" || typeof d.id !== "string" || !Array.isArray(d.messages)) return null;
    const messages = (d.messages as ChatMessage[]).filter((m) => m && typeof m.id === "string" && typeof m.kind === "string");
    if (messages.length === 0) return null;
    return {
      id: d.id,
      title: String(d.title || "Zaimportowana rozmowa"),
      groupId: "",
      updatedAt: Date.now(),
      messages: messages.map((m) => ({ ...m, streaming: false })),
      messagesLoaded: true,
    };
  } catch {
    return null;
  }
}

/** Dodaje rozmowę do listy; przy kolizji id nadaje nowe, więc nic nie jest nadpisywane. */
export function addImportedThread(existing: ChatThread[], thread: ChatThread, newId: () => string): ChatThread[] {
  const id = existing.some((t) => t.id === thread.id) ? newId() : thread.id;
  return [{ ...thread, id }, ...existing];
}

const OWNED = /^(cascade|kaskada)_/;
const KEEP_ALWAYS = new Set(["cascade_data_owner_v1"]);
const SECRETS = /api_keys|github_token|github_accounts|device_key/;

/** Usuwa dane aplikacji z localStorage. Klucze API i tokeny zostają, jeśli includeSecrets=false. Zwraca liczbę usuniętych wpisów. */
export function clearLocalData(storage: Storage, includeSecrets: boolean): number {
  let n = 0;
  for (const key of Object.keys(storage)) {
    if (!OWNED.test(key) || KEEP_ALWAYS.has(key)) continue;
    if (!includeSecrets && SECRETS.test(key)) continue;
    storage.removeItem(key);
    n++;
  }
  return n;
}
