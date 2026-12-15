import type { ModelConfig } from "../types";

export type ModelAccess = "free" | "paid" | "unknown";

/**
 * Czy korzystanie z modelu kosztuje. Płatne = ma cennik powyżej zera albo pochodzi od dostawcy,
 * który nie ma darmowych modeli (OpenAI, Anthropic). Brak danych = "unknown" (bez oznaczenia).
 */
export function modelAccess(model: Pick<ModelConfig, "provider" | "isFree" | "inputPer1MUsd" | "outputPer1MUsd">): ModelAccess {
  if (model.provider === "ollama" || model.isFree === true) return "free";
  const { inputPer1MUsd: input, outputPer1MUsd: output } = model;
  if (typeof input === "number" && typeof output === "number") {
    return input === 0 && output === 0 ? "free" : "paid";
  }
  if (model.provider === "openai" || model.provider === "anthropic") return "paid";
  return "unknown";
}

export function priceLabel(model: Pick<ModelConfig, "inputPer1MUsd" | "outputPer1MUsd">): string {
  const { inputPer1MUsd: input, outputPer1MUsd: output } = model;
  if (typeof input !== "number" || typeof output !== "number" || (input === 0 && output === 0)) return "";
  const fmt = (n: number) => (n >= 1 ? n.toFixed(2).replace(/\.00$/, "") : String(n));
  return `$${fmt(input)} / $${fmt(output)} za 1 mln tokenów`;
}
