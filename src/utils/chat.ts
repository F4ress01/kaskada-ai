import type { ChatMessage, ChatThread } from "../types";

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
