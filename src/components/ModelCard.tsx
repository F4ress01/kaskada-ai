import { Check, RotateCcw } from "lucide-react";
import type { ModelConfig } from "../types";
import { isExhausted } from "../services/cascade";

interface ModelCardProps {
  model: ModelConfig;
  hasKey: boolean;
  isActive: boolean;
  onSelect: (modelId: string) => void;
  onUnlock: (modelId: string) => void;
}

export function ModelCard({
  model,
  hasKey,
  isActive,
  onSelect,
  onUnlock,
}: ModelCardProps) {
  const exhausted = isExhausted(model);
  const isSelectable = model.enabled && hasKey && !exhausted;

  let statusText = "Gotowy";
  let statusClass = "status-ready";
  if (!hasKey) {
    statusText = "Brak klucza";
    statusClass = "status-nokey";
  } else if (exhausted) {
    statusText = "Limit";
    statusClass = "status-exhausted";
  } else if (isActive) {
    statusText = "Aktywny";
    statusClass = "status-active";
  }

  const usedTokens = typeof model.usedTokens === "number" ? model.usedTokens : 0;
  const unknownCount =
    typeof model.unknownTokenResponses === "number" ? model.unknownTokenResponses : 0;

  const tokenSummary =
    usedTokens > 0
      ? `${usedTokens.toLocaleString("pl-PL")} tok${
          unknownCount > 0 ? " (+ nieznane)" : ""
        }`
      : unknownCount > 0
        ? "Brak danych o tokenach"
        : "0 tok";

  return (
    <div
      className={[
        "model-row-item",
        isActive ? "is-active" : "",
        !isSelectable ? "is-muted" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <button
        type="button"
        className="model-row-btn"
        disabled={!isSelectable}
        onClick={() => onSelect(model.id)}
      >
        <div className="model-row-main">
          <span className={`family-tag family-${model.family.toLowerCase()}`}>
            {model.family === "Inne" ? model.provider.toUpperCase() : model.family}
          </span>
          <span className="model-row-name">{model.name}</span>
          {isActive && <Check size={14} className="model-row-check" />}
        </div>
        <div className="model-row-meta">
          <span>{model.note}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{tokenSummary}</span>
        </div>
      </button>

      <div className="model-row-right">
        <span className={`model-status ${statusClass}`}>{statusText}</span>
        {exhausted && (
          <button
            type="button"
            className="icon-btn-sm"
            onClick={() => onUnlock(model.id)}
            title="Odblokuj model"
            aria-label="Odblokuj model"
          >
            <RotateCcw size={12} />
          </button>
        )}
      </div>
    </div>
  );
}
