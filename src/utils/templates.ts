import { addTombstone, touchExtras } from "./extras";

/** Własne komendy /nazwa z zapisanym tekstem (np. „/tłumacz"). W treści `{{tekst}}` zastępuje to, co wpiszesz po komendzie. */
const KEY = "kaskada_templates_v1";
const NAME_RE = /^[\p{L}\p{N}_-]{1,24}$/u;
export const RESERVED = ["nowa", "model", "instrukcja", "porównaj", "pamiętaj", "pamięć", "koszty", "pr", "eksport", "szablon", "usuńszablon"];

export interface Template {
  name: string;
  text: string;
  at: number;
}

export function loadTemplates(): Template[] {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "{}") as Record<string, { text: string; at: number }>;
    return Object.entries(p)
      .filter(([, v]) => v && typeof v.text === "string")
      .map(([name, v]) => ({ name, text: v.text, at: v.at || 0 }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

export function validateTemplateName(name: string): string | null {
  const n = name.trim().toLowerCase();
  if (!NAME_RE.test(n)) return "Nazwa: 1–24 znaków (litery, cyfry, - lub _).";
  if (RESERVED.includes(n)) return `„${n}" jest nazwą wbudowanej komendy.`;
  return null;
}

export function saveTemplate(name: string, text: string): string | null {
  const err = validateTemplateName(name);
  if (err) return err;
  if (!text.trim()) return "Podaj treść szablonu.";
  try {
    const all: Record<string, { text: string; at: number }> = {};
    loadTemplates().forEach((t) => { all[t.name] = { text: t.text, at: t.at }; });
    all[name.trim().toLowerCase()] = { text: text.trim().slice(0, 4000), at: Date.now() };
    localStorage.setItem(KEY, JSON.stringify(all));
    touchExtras();
    return null;
  } catch {
    return "Nie udało się zapisać szablonu.";
  }
}

export function removeTemplate(name: string): boolean {
  const n = name.trim().toLowerCase();
  const list = loadTemplates();
  if (!list.some((t) => t.name === n)) return false;
  const all: Record<string, { text: string; at: number }> = {};
  list.filter((t) => t.name !== n).forEach((t) => { all[t.name] = { text: t.text, at: t.at }; });
  localStorage.setItem(KEY, JSON.stringify(all));
  addTombstone(`t:${n}`);
  touchExtras();
  return true;
}

export function expandTemplate(text: string, arg: string): string {
  const a = arg.trim();
  if (/\{\{[^}]*\}\}/.test(text)) return text.replace(/\{\{[^}]*\}\}/g, a);
  return a ? `${text}\n\n${a}` : text;
}
