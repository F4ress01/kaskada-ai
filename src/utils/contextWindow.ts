import type { ApiHistoryItem, ModelConfig } from "../types";

/** Przybliżone okna kontekstu (tokeny). Dokładna wartość zależy od modelu, więc zakładamy ostrożnie. */
export function contextWindowFor(model: Pick<ModelConfig, "family" | "id" | "name"> | null | undefined): number {
  if (!model) return 128_000;
  const id = `${model.id} ${model.name}`.toLowerCase();
  if (/gemini/.test(id)) return 1_000_000;
  if (/claude|fable|opus|sonnet|haiku/.test(id)) return 200_000;
  if (/gpt|o3|o4/.test(id)) return 128_000;
  if (/llama|mistral|qwen|deepseek|gemma/.test(id)) return 32_000;
  return 64_000;
}

export const COMPACT_AT = 0.8;

export const estimateTextTokensLocal = (text: string): number => Math.ceil(text.length / 3.6);

export function estimateHistoryTokens(history: ApiHistoryItem[], systemPrompt = ""): number {
  let total = estimateTextTokensLocal(systemPrompt);
  for (const h of history) total += estimateTextTokensLocal(h.content) + 6 + (h.attachments?.length ?? 0) * 900;
  return total;
}

export interface CompactPlan {
  older: ApiHistoryItem[];
  recent: ApiHistoryItem[];
}

/**
 * Dzieli historię: nowsze wiadomości zostają w całości (do ~40% okna), starsze trafiają do streszczenia.
 * Zwraca null, gdy kompresja nie jest potrzebna lub nie ma czego streszczać. Część „recent" zawsze zaczyna się od wiadomości użytkownika.
 */
export function planCompaction(history: ApiHistoryItem[], windowTokens: number, systemPrompt = ""): CompactPlan | null {
  if (estimateHistoryTokens(history, systemPrompt) < windowTokens * COMPACT_AT) return null;
  const budget = windowTokens * 0.4;
  let used = 0;
  let cut = history.length;
  for (let i = history.length - 1; i >= 0; i--) {
    const cost = estimateTextTokensLocal(history[i].content) + 6 + (history[i].attachments?.length ?? 0) * 900;
    if (used + cost > budget && cut < history.length) break;
    used += cost;
    cut = i;
  }
  while (cut < history.length && history[cut].role !== "user") cut++;
  if (cut <= 1 || cut >= history.length) return null;
  return { older: history.slice(0, cut), recent: history.slice(cut) };
}

export const SUMMARY_SYSTEM_PROMPT =
  "Streszczasz wcześniejszą część rozmowy dla asystenta AI. Zachowaj: cel użytkownika, podjęte decyzje, ustalone fakty, nazwy plików, fragmenty kodu istotne dalej i otwarte zadania. Pisz zwięźle po polsku, jako punkty. Nie dodawaj komentarzy.";

export function transcriptForSummary(older: ApiHistoryItem[], maxChars = 60_000): string {
  const text = older.map((h) => `${h.role === "user" ? "Użytkownik" : "Asystent"}: ${h.content}`).join("\n\n");
  return text.length > maxChars ? `${text.slice(0, maxChars / 2)}\n[...]\n${text.slice(-maxChars / 2)}` : text;
}

export function withSummary(summary: string, recent: ApiHistoryItem[]): ApiHistoryItem[] {
  return [
    { role: "user", content: `[STRESZCZENIE WCZEŚNIEJSZEJ CZĘŚCI ROZMOWY]\n${summary}` },
    { role: "assistant", content: "Przyjąłem streszczenie wcześniejszej rozmowy i kontynuuję." },
    ...recent,
  ];
}
