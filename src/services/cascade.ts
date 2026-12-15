import type { ApiHistoryItem, ApiKeys, ModelConfig, ProviderType, SwitchMode } from "../types";
import { classifyProviderError, TEMPORARY_COOLDOWN_MS } from "./errors";
import { isAbortError, streamFromModel } from "./providers";

export function hasKeyForProvider(
  provider: ProviderType,
  keys: ApiKeys,
  serverGeminiReady = false
): boolean {
  if (provider === "gemini" && serverGeminiReady) return true;
  if (provider === "ollama") return keys.ollamaEnabled;
  return keys[provider].trim().length > 4;
}

/** Chwilowa blokada (retryAt) sama wygasa, pozostałe trzeba odblokować ręcznie. */
export function isExhausted(model: ModelConfig, now = Date.now()): boolean {
  if (!model.exhausted) return false;
  return !(typeof model.retryAt === "number" && now >= model.retryAt);
}

export function isModelReady(
  model: ModelConfig,
  keys: ApiKeys,
  serverGeminiReady = false,
  brokenModelIds?: ReadonlySet<string>
): boolean {
  return (
    model.enabled &&
    !isExhausted(model) &&
    !brokenModelIds?.has(model.id) &&
    hasKeyForProvider(model.provider, keys, serverGeminiReady)
  );
}

export function getNextAvailableModel(
  list: ModelConfig[],
  keys: ApiKeys,
  serverGeminiReady = false,
  brokenModelIds?: ReadonlySet<string>
): ModelConfig | null {
  return list.find((m) => isModelReady(m, keys, serverGeminiReady, brokenModelIds)) ?? null;
}

export function resolveActiveModel(
  list: ModelConfig[],
  keys: ApiKeys,
  switchMode: SwitchMode,
  selectedModelId: string | null,
  serverGeminiReady = false,
  brokenModelIds?: ReadonlySet<string>
): ModelConfig | null {
  if (switchMode === "manual" && selectedModelId) {
    const chosen = list.find((m) => m.id === selectedModelId);
    if (chosen && isModelReady(chosen, keys, serverGeminiReady, brokenModelIds)) {
      return chosen;
    }
  }
  return getNextAvailableModel(list, keys, serverGeminiReady, brokenModelIds);
}

export interface RunCascadeOptions {
  list: ModelConfig[];
  keys: ApiKeys;
  serverGeminiReady?: boolean;
  brokenModelIds?: ReadonlySet<string>;
  switchMode: SwitchMode;
  selectedModelId: string | null;
  history: ApiHistoryItem[];
  systemPrompt: string;
  signal: AbortSignal;
  onModelStart: (model: ModelConfig) => void;
  onChunk: (partialText: string) => void;
  onSuccess: (result: {
    model: ModelConfig;
    reply: string;
    tokens: number | null;
    inputTokens: number | null;
    outputTokens: number | null;
    ms: number;
  }) => void;
  onSwitch: (notice: string) => void;
  onError: (message: string) => void;
  onModelError?: (model: ModelConfig, err: unknown, message: string) => void;
  onAborted: (partialText: string, model: ModelConfig) => void;
  onModelsMutated: (updatedList: ModelConfig[]) => void;
}

export async function runCascade({
  list,
  keys,
  serverGeminiReady = false,
  brokenModelIds,
  switchMode,
  selectedModelId,
  history,
  systemPrompt,
  signal,
  onModelStart,
  onChunk,
  onSuccess,
  onSwitch,
  onError,
  onModelError,
  onAborted,
  onModelsMutated,
}: RunCascadeOptions): Promise<void> {
  const workingList = list.map((m) => ({ ...m }));
  let model = resolveActiveModel(
    workingList,
    keys,
    switchMode,
    selectedModelId,
    serverGeminiReady,
    brokenModelIds
  );

  while (model) {
    onModelStart(model);
    let lastPartial = "";

    try {
      const result = await streamFromModel({
        model,
        history,
        systemPrompt,
        keys,
        signal,
        onChunk: (partial) => {
          lastPartial = partial;
          onChunk(partial);
        },
      });

      if (result.tokens !== null) {
        model.usedTokens += result.tokens;
      } else {
        model.unknownTokenResponses += 1;
      }

      model.exhausted = false;
      model.exhaustReason = "";
      delete model.retryAt;

      onSuccess({
        model,
        reply: result.reply,
        tokens: result.tokens,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        ms: result.ms,
      });

      onModelsMutated(workingList);
      return;
    } catch (err) {
      if (isAbortError(err)) {
        onAborted(lastPartial, model);
        return;
      }

      const message = err instanceof Error ? err.message : "Nieznany błąd";
      onModelError?.(model, err, message);

      const failure = classifyProviderError(err);
      if (switchMode === "cascade" && !lastPartial && failure) {
        model.exhausted = true;
        model.exhaustReason = "Limit / niedostępny";
        if (failure === "temporary") model.retryAt = Date.now() + TEMPORARY_COOLDOWN_MS;
        else delete model.retryAt;
        onModelsMutated(workingList);
        const next = getNextAvailableModel(workingList, keys, serverGeminiReady, brokenModelIds);
        if (next) {
          onSwitch(`${model.name} osiągnął limit lub jest niedostępny. Przełączam na ${next.name}.`);
          model = next;
          continue;
        }
        onError("Wszystkie dostępne modele osiągnęły limity lub są niedostępne.");
        return;
      }

      onError(`Błąd modelu ${model.name} (${model.provider}): ${message}`);
      return;
    }
  }
}
