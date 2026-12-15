import type { ChatMessage, MessageMeta, ModelConfig } from "../types";

export const USD_TO_PLN_APPROX = 4.0;

export function findModelConfigForMeta(
  models: ModelConfig[],
  meta?: MessageMeta,
  modelId?: string
): ModelConfig | undefined {
  if (modelId) {
    const byId = models.find((m) => m.id === modelId);
    if (byId) return byId;
  }
  if (!meta) return undefined;
  return models.find((m) => m.name === meta.modelName && m.provider === meta.provider);
}

export function calculateMessageCostUsd(
  meta: MessageMeta | undefined,
  model: ModelConfig | undefined
): number | null {
  if (!meta) return null;
  if (meta.provider === "ollama" || model?.isFree) return 0;

  if (
    typeof model?.inputPer1MUsd !== "number" ||
    typeof model?.outputPer1MUsd !== "number"
  ) {
    return null;
  }

  if (
    typeof meta.inputTokens !== "number" ||
    !Number.isFinite(meta.inputTokens) ||
    typeof meta.outputTokens !== "number" ||
    !Number.isFinite(meta.outputTokens)
  ) {
    return null;
  }

  const long =
    typeof model.longPromptTokens === "number" &&
    typeof model.longInputPer1MUsd === "number" &&
    typeof model.longOutputPer1MUsd === "number" &&
    meta.inputTokens > model.longPromptTokens;
  const inputRate = long ? (model.longInputPer1MUsd as number) : model.inputPer1MUsd;
  const outputRate = long ? (model.longOutputPer1MUsd as number) : model.outputPer1MUsd;
  return (meta.inputTokens / 1_000_000) * inputRate + (meta.outputTokens / 1_000_000) * outputRate;
}

export function formatUsdPln(usd: number): string {
  if (usd === 0) return "$0.00 (bezpłatny)";
  const pln = usd * USD_TO_PLN_APPROX;
  const usdStr =
    usd < 0.0001 ? "<$0.0001" : `$${usd.toFixed(usd < 0.01 ? 4 : 3)}`;
  const plnStr =
    pln < 0.001
      ? "<0,001 zł"
      : `${pln.toFixed(pln < 0.05 ? 3 : 2).replace(".", ",")} zł`;
  return `${usdStr} (~${plnStr})`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const totalSeconds = ms / 1000;
  if (totalSeconds < 60) {
    const rounded = Math.max(0.1, Math.round(totalSeconds * 10) / 10);
    return `${rounded.toLocaleString("pl-PL", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
  }
  const wholeSeconds = Math.round(totalSeconds);
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const seconds = wholeSeconds % 60;
  if (hours > 0) {
    return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
  }
  return seconds > 0 ? `${minutes} min ${seconds} s` : `${minutes} min`;
}

export function formatMessageCostLabel(
  meta: MessageMeta | undefined,
  models: ModelConfig[],
  modelId?: string
): string {
  const model = findModelConfigForMeta(models, meta, modelId);
  const usd = calculateMessageCostUsd(meta, model);
  if (usd === null) {
    return "";
  }
  return formatUsdPln(usd);
}

export interface CostSummary {
  totalUsd: number;
  knownResponses: number;
  unknownResponses: number;
}

export function computeThreadCostSummary(
  messages: ChatMessage[],
  models: ModelConfig[]
): CostSummary {
  let totalUsd = 0;
  let knownResponses = 0;
  let unknownResponses = 0;

  for (const msg of messages) {
    if (msg.kind === "assistant" && msg.meta) {
      const model = findModelConfigForMeta(models, msg.meta);
      const cost = calculateMessageCostUsd(msg.meta, model);
      if (cost !== null) {
        totalUsd += cost;
        knownResponses += 1;
      } else {
        unknownResponses += 1;
      }
    } else if (msg.kind === "assistant-compare" && msg.comparisons) {
      for (const comp of msg.comparisons) {
        if (!comp.meta) continue;
        const model = findModelConfigForMeta(models, comp.meta, comp.modelId);
        const cost = calculateMessageCostUsd(comp.meta, model);
        if (cost !== null) {
          totalUsd += cost;
          knownResponses += 1;
        } else {
          unknownResponses += 1;
        }
      }
    }
  }

  return { totalUsd, knownResponses, unknownResponses };
}
