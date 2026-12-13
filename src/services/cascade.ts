import type { ApiHistoryItem, ApiKeys, ModelConfig, ProviderType, SwitchMode } from "../types";
import { isAbortError, isQuotaOrUnavailableError, streamFromModel } from "./providers";

export function hasKeyForProvider(provider: ProviderType, keys: ApiKeys): boolean {
  if (provider === "demo") return true;
  if (provider === "ollama") return keys.ollamaEnabled;
  return keys[provider].trim().length > 4;
}

export function isModelReady(model: ModelConfig, keys: ApiKeys): boolean {
  return (
    model.enabled &&
    !model.exhausted &&
    model.usedTokens < model.tokenLimit &&
    hasKeyForProvider(model.provider, keys)
  );
}

export function getNextAvailableModel(list: ModelConfig[], keys: ApiKeys): ModelConfig | null {
  return list.find((m) => isModelReady(m, keys)) ?? null;
}

export function resolveActiveModel(
  list: ModelConfig[],
  keys: ApiKeys,
  switchMode: SwitchMode,
  selectedModelId: string | null
): ModelConfig | null {
  if (switchMode === "manual" && selectedModelId) {
    const chosen = list.find((m) => m.id === selectedModelId);
    if (chosen && isModelReady(chosen, keys)) {
      return chosen;
    }
  }
  return getNextAvailableModel(list, keys);
}

export interface RunCascadeOptions {
  list: ModelConfig[];
  keys: ApiKeys;
  switchMode: SwitchMode;
  selectedModelId: string | null;
  history: ApiHistoryItem[];
  systemPrompt: string;
  signal: AbortSignal;
  onModelStart: (model: ModelConfig, tierNumber: number) => void;
  onChunk: (partialText: string) => void;
  onSuccess: (result: {
    model: ModelConfig;
    tierNumber: number;
    reply: string;
    tokens: number;
    ms: number;
  }) => void;
  onSwitch: (notice: string) => void;
  onError: (message: string) => void;
  onAborted: (partialText: string, model: ModelConfig, tierNumber: number) => void;
  onLog: (message: string) => void;
  onModelsMutated: (updatedList: ModelConfig[]) => void;
}

export async function runCascade({
  list,
  keys,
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
  onAborted,
  onLog,
  onModelsMutated,
}: RunCascadeOptions): Promise<void> {
  const workingList = list.map((m) => ({ ...m }));
  let model = resolveActiveModel(workingList, keys, switchMode, selectedModelId);

  while (model) {
    const tierNumber = workingList.indexOf(model) + 1;
    onLog(`Wysyłanie do: ${model.name} (${model.provider.toUpperCase()})...`);
    onModelStart(model, tierNumber);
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

      model.usedTokens += result.tokens;
      onSuccess({
        model,
        tierNumber,
        reply: result.reply,
        tokens: result.tokens,
        ms: result.ms,
      });

      if (model.usedTokens >= model.tokenLimit) {
        model.exhausted = true;
        model.exhaustReason = "Zużyto lokalny limit tokenów";
        if (switchMode === "cascade") {
          const next = getNextAvailableModel(workingList, keys);
          if (next) {
            const msg = `Model ${model.name} osiągnął limit (${model.usedTokens}/${model.tokenLimit}). Kolejna wiadomość użyje: ${next.name}.`;
            onSwitch(msg);
            onLog(msg);
          } else {
            onError(`Model ${model.name} zużył limit i był ostatnim dostępnym modelem.`);
          }
        } else {
          const msg = `Model ${model.name} osiągnął lokalny limit tokenów (${model.usedTokens}/${model.tokenLimit}). Wybierz inny model lub zresetuj licznik.`;
          onSwitch(msg);
          onLog(msg);
        }
      }

      onModelsMutated(workingList);
      return;
    } catch (err) {
      if (isAbortError(err)) {
        const estTokens = lastPartial ? Math.max(1, Math.ceil(lastPartial.length / 4)) : 0;
        model.usedTokens += estTokens;
        onModelsMutated(workingList);
        onAborted(lastPartial, model, tierNumber);
        onLog(`Zatrzymano generowanie (${model.name}).`);
        return;
      }

      const message = err instanceof Error ? err.message : "Nieznany błąd";
      onLog(`Błąd ${model.name}: ${message}`);

      if (switchMode === "cascade" && !lastPartial && isQuotaOrUnavailableError(err)) {
        model.exhausted = true;
        model.exhaustReason = "Limit / niedostępny";
        onModelsMutated(workingList);
        const next = getNextAvailableModel(workingList, keys);
        if (next) {
          const notice = `${model.name} niedostępny lub osiągnął limit. Przełączam na: ${next.name}...`;
          onSwitch(notice);
          onLog(notice);
          model = next;
          continue;
        }
        onError("Wszystkie dostępne modele w kaskadzie wyczerpały swoje limity.");
        return;
      }

      onError(`Błąd modelu ${model.name} (${model.provider}): ${message}`);
      return;
    }
  }
}
