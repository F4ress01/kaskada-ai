import type { ChatAttachment, ChatMessage, ChatThread } from "../types";

export function makeId(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function threadMatches(thread: ChatThread, q: string): boolean {
  const has = (text: string | undefined) => Boolean(text && text.toLowerCase().includes(q));
  return (
    has(thread.title) ||
    thread.messages.some((m) => has(m.content) || m.comparisons?.some((c) => has(c.content)))
  );
}

export function formatMessageTokens(meta?: ChatMessage["meta"]): string {
  if (!meta) return "";
  const { tokens, inputTokens, outputTokens } = meta;
  if (typeof tokens !== "number" || !Number.isFinite(tokens)) {
    return "Brak danych o tokenach od dostawcy";
  }
  if (
    typeof inputTokens === "number" &&
    Number.isFinite(inputTokens) &&
    typeof outputTokens === "number" &&
    Number.isFinite(outputTokens)
  ) {
    return `${tokens.toLocaleString("pl-PL")} tok (${inputTokens.toLocaleString("pl-PL")} wej. / ${outputTokens.toLocaleString("pl-PL")} wyj.)`;
  }
  return `${tokens.toLocaleString("pl-PL")} tok`;
}

export function estimateTextTokens(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 3.8));
}

function estimateAttachmentTokens(attachments?: ChatAttachment[]): number {
  if (!attachments?.length) return 0;
  let total = 0;
  for (const att of attachments) {
    if (att.kind === "image") {
      total += 950;
    } else if (att.textContent) {
      total += estimateTextTokens(att.textContent) + 12;
    }
  }
  return total;
}

export function estimateThreadContextTokens({
  messages,
  systemPrompt = "",
  pendingAttachments = [],
  promptDraft = "",
}: {
  messages: ChatMessage[];
  systemPrompt?: string;
  pendingAttachments?: ChatAttachment[];
  promptDraft?: string;
}): number {
  let total = estimateTextTokens(systemPrompt);
  for (const msg of messages) {
    if (msg.kind === "user") {
      total += estimateTextTokens(msg.content) + estimateAttachmentTokens(msg.attachments) + 6;
    } else if (msg.kind === "assistant") {
      total += estimateTextTokens(msg.content) + 6;
    } else if (msg.kind === "assistant-compare" && msg.comparisons?.length) {
      const chosen =
        msg.comparisons.find((c) => c.id === msg.selectedCompareId && !c.error) ||
        msg.comparisons.find((c) => !c.error && c.content.trim());
      if (chosen) {
        total += estimateTextTokens(chosen.content) + 6;
      }
    }
  }
  total += estimateAttachmentTokens(pendingAttachments);
  total += estimateTextTokens(promptDraft);
  return total;
}

export function formatContextTokensLabel(tokens: number): string {
  if (tokens <= 0) return "0 tok";
  if (tokens >= 10_000) {
    return `~${(tokens / 1000).toFixed(1).replace(".", ",")} tys. tok`;
  }
  return `~${tokens.toLocaleString("pl-PL")} tok`;
}

export type ThreadTimeGroupLabel = "Dzisiaj" | "Wczoraj" | "Ostatnie 7 dni" | "Starsze";

export interface ThreadTimeGroup {
  label: ThreadTimeGroupLabel;
  threads: ChatThread[];
}

export function groupThreadsByDate(threads: ChatThread[], now = Date.now()): ThreadTimeGroup[] {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();
  const yesterdayMs = todayMs - 24 * 60 * 60 * 1000;
  const sevenDaysMs = todayMs - 7 * 24 * 60 * 60 * 1000;

  const buckets: Record<ThreadTimeGroupLabel, ChatThread[]> = {
    Dzisiaj: [],
    Wczoraj: [],
    "Ostatnie 7 dni": [],
    Starsze: [],
  };

  for (const thread of threads) {
    const ts = Number.isFinite(thread.updatedAt) ? thread.updatedAt : 0;
    if (ts >= todayMs) buckets.Dzisiaj.push(thread);
    else if (ts >= yesterdayMs) buckets.Wczoraj.push(thread);
    else if (ts >= sevenDaysMs) buckets["Ostatnie 7 dni"].push(thread);
    else buckets.Starsze.push(thread);
  }

  const order: ThreadTimeGroupLabel[] = ["Dzisiaj", "Wczoraj", "Ostatnie 7 dni", "Starsze"];
  return order
    .filter((label) => buckets[label].length > 0)
    .map((label) => ({ label, threads: buckets[label] }));
}

/** Krótki fragment wiadomości z trafieniem — pokazywany w panelu bocznym podczas wyszukiwania. */
export function matchSnippet(thread: ChatThread, q: string, radius = 36): string {
  const needle = q.trim().toLowerCase();
  if (!needle || thread.title.toLowerCase().includes(needle)) return "";
  for (const m of thread.messages) {
    const texts = [m.content, ...(m.comparisons?.map((c) => c.content) ?? [])];
    for (const text of texts) {
      if (!text) continue;
      const idx = text.toLowerCase().indexOf(needle);
      if (idx < 0) continue;
      const from = Math.max(0, idx - radius);
      const to = Math.min(text.length, idx + needle.length + radius);
      const piece = text.slice(from, to).replace(/\s+/g, " ").trim();
      return `${from > 0 ? "…" : ""}${piece}${to < text.length ? "…" : ""}`;
    }
  }
  return "";
}

/** Długie rozmowy: ostatnie `count` wiadomości + liczba ukrytych starszych. */
export function windowMessages<T>(messages: T[], count: number): { shown: T[]; hidden: number } {
  const hidden = Math.max(0, messages.length - count);
  return { shown: hidden > 0 ? messages.slice(hidden) : messages, hidden };
}
