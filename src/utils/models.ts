import { DEFAULT_MODELS } from "../data/models";
import type { ModelConfig, ModelFamily, ProviderType } from "../types";

/** Modele wyłączone przez dostawców (lub wyłączane 14.01.2027) — usuwane też z zapisanej listy. */
export const RETIRED_MODEL_IDS = new Set([
  "claude-sonnet-4-20250514",
  "claude-3-7-sonnet-latest",
  "claude-3-5-haiku-latest",
  "claude-3-5-sonnet-latest",
  "claude-3-opus-latest",
  "gpt-4o",
  "gpt-4.1",
  "gpt-4.1-mini",
  "o4-mini",
]);

export function familyForProvider(provider: ProviderType): ModelFamily {
  if (provider === "openai") return "GPT";
  if (provider === "anthropic") return "Claude";
  if (provider === "gemini") return "Gemini";
  return "Inne";
}

export function createCustomModel(provider: ProviderType, id: string): ModelConfig {
  return {
    id,
    name: id,
    provider,
    family: familyForProvider(provider),
    note: "Dodany z API dostawcy",
    usedTokens: 0,
    unknownTokenResponses: 0,
    exhausted: false,
    exhaustReason: "",
    enabled: true,
    custom: true,
    inputPer1MUsd: null,
    outputPer1MUsd: null,
  };
}

/** Zapisana lista (z kolejnością użytkownika) + nowe modele domyślne − wycofane. */
export function mergeSavedModels(saved: ModelConfig[]): ModelConfig[] {
  const kept = saved.filter((m) => m.custom || !RETIRED_MODEL_IDS.has(m.id));
  const known = new Set(kept.map((m) => m.id));
  const merged: ModelConfig[] = kept.map((m) => {
    const def = DEFAULT_MODELS.find((d) => d.id === m.id);
    const forceFree = def?.isFree === true;
    return {
      ...m,
      name: def && m.name === m.id ? def.name : m.name,
      custom: def ? undefined : m.custom,
      family: m.family || def?.family || "Inne",
      usedTokens: typeof m.usedTokens === "number" ? m.usedTokens : 0,
      unknownTokenResponses: typeof m.unknownTokenResponses === "number" ? m.unknownTokenResponses : 0,
      inputPer1MUsd: forceFree ? 0 : typeof m.inputPer1MUsd === "number" ? m.inputPer1MUsd : (def?.inputPer1MUsd ?? null),
      outputPer1MUsd: forceFree ? 0 : typeof m.outputPer1MUsd === "number" ? m.outputPer1MUsd : (def?.outputPer1MUsd ?? null),
      isFree: forceFree ? true : typeof m.isFree === "boolean" ? m.isFree : def?.isFree,
      vision: typeof m.vision === "boolean" ? m.vision : def?.vision,
      longPromptTokens: m.longPromptTokens ?? def?.longPromptTokens,
      longInputPer1MUsd: m.longInputPer1MUsd ?? def?.longInputPer1MUsd,
      longOutputPer1MUsd: m.longOutputPer1MUsd ?? def?.longOutputPer1MUsd,
    };
  });
  for (const def of DEFAULT_MODELS) {
    if (!known.has(def.id)) merged.push({ ...def });
  }
  return merged;
}

export function swapModels(models: ModelConfig[], firstId: string, secondId: string): ModelConfig[] {
  const a = models.findIndex((m) => m.id === firstId);
  const b = models.findIndex((m) => m.id === secondId);
  if (a < 0 || b < 0) return models;
  const next = [...models];
  [next[a], next[b]] = [next[b], next[a]];
  return next;
}
