import { addTombstone, touchExtras } from "./extras";
/** Pamięć: krótkie fakty o użytkowniku, dołączane do instrukcji systemowej w każdej rozmowie. Trzymane tylko lokalnie. */
const KEY = "kaskada_memory_v1";
export const MAX_MEMORY_ITEMS = 40;
export const MAX_MEMORY_CHARS = 300;

export interface MemoryItem {
  id: string;
  text: string;
  at: number;
}

export function loadMemory(): MemoryItem[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(parsed)
      ? parsed.filter((m): m is MemoryItem => m && typeof m.id === "string" && typeof m.text === "string")
      : [];
  } catch {
    return [];
  }
}

function save(items: MemoryItem[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(items));
    touchExtras();
  } catch {
    // ignore
  }
}

export function addMemory(text: string): MemoryItem[] {
  const clean = text.trim().replace(/\s+/g, " ").slice(0, MAX_MEMORY_CHARS);
  const items = loadMemory();
  if (!clean || items.some((m) => m.text.toLowerCase() === clean.toLowerCase())) return items;
  const next = [...items, { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, text: clean, at: Date.now() }].slice(-MAX_MEMORY_ITEMS);
  save(next);
  return next;
}

export function removeMemory(id: string): MemoryItem[] {
  addTombstone(`m:${id}`);
  const next = loadMemory().filter((m) => m.id !== id);
  save(next);
  return next;
}

export function clearMemory(): void {
  loadMemory().forEach((m) => addTombstone(`m:${m.id}`));
  save([]);
}

export function memoryPrompt(items: MemoryItem[] = loadMemory()): string {
  if (items.length === 0) return "";
  return `[PAMIĘĆ O UŻYTKOWNIKU]\nUżytkownik sam zapisał te fakty — uwzględniaj je tylko tam, gdzie pomagają w odpowiedzi, i nie wspominaj, że masz pamięć:\n${items.map((m) => `- ${m.text}`).join("\n")}`;
}
