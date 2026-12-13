import { ArrowDown, ArrowUp, RotateCcw } from "lucide-react";
import type { ModelConfig, SwitchMode } from "../types";

interface ModelCardProps {
  model: ModelConfig;
  index: number;
  totalCount: number;
  hasKey: boolean;
  isActive: boolean;
  switchMode: SwitchMode;
  onSelect: (modelId: string) => void;
  onMove: (modelId: string, direction: -1 | 1) => void;
  onToggle: (modelId: string) => void;
  onUnlock: (modelId: string) => void;
  onChangeLimit: (modelId: string, limit: number) => void;
}

export function ModelCard({
  model,
  index,
  totalCount,
  hasKey,
  isActive,
  switchMode,
  onSelect,
  onMove,
  onToggle,
  onUnlock,
  onChangeLimit,
}: ModelCardProps) {
  const isExhausted = model.exhausted || model.usedTokens >= model.tokenLimit;
  const isSelectable = model.enabled && hasKey && !isExhausted;
  const pct = Math.min(100, Math.round((model.usedTokens / Math.max(1, model.tokenLimit)) * 100));

  let statusText = "Gotowy";
  let statusClass = "status-ready";
  if (!model.enabled) {
    statusText = "Wyłączony";
  } else if (!hasKey) {
    statusText = "Brak klucza";
    statusClass = "status-nokey";
  } else if (isExhausted) {
    statusText = "Limit";
    statusClass = "status-exhausted";
  } else if (isActive) {
    statusText = "Aktywny";
    statusClass = "status-active";
  }

  return (
    <div
      className={[
        "c-model-card",
        isActive ? "is-active" : "",
        isExhausted ? "is-exhausted" : "",
        !hasKey || !model.enabled ? "is-muted" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="c-model-row">
        <button
          type="button"
          className="c-model-select-trigger"
          disabled={!isSelectable}
          onClick={() => onSelect(model.id)}
          title={
            isSelectable
              ? `Przełącz na ${model.name}`
              : !hasKey
                ? "Dodaj klucz API w ustawieniach, aby użyć tego modelu"
                : "Model niedostępny"
          }
        >
          <span className="c-model-rank font-mono tabular-nums">#{index + 1}</span>
          <span className="c-model-name" title={model.name}>
            {model.name}
          </span>
        </button>
        <span className={`c-status-text ${statusClass}`}>{statusText}</span>
      </div>

      <div className="c-model-sub">
        <span>{model.family}</span>
        <span aria-hidden="true">·</span>
        <span>{model.provider.toUpperCase()}</span>
        <span aria-hidden="true">·</span>
        <span>{model.exhaustReason || model.note}</span>
      </div>

      <div className="c-progress-track">
        <div className="c-progress-fill" style={{ width: `${pct}%` }} />
      </div>

      <div className="c-model-footer">
        <span className="font-mono tabular-nums">
          {model.usedTokens.toLocaleString("pl-PL")} / {model.tokenLimit.toLocaleString("pl-PL")}
        </span>
        <div className="c-model-btns">
          {switchMode === "manual" && isSelectable && !isActive && (
            <button
              type="button"
              className="c-icon-mini c-use-btn"
              onClick={() => onSelect(model.id)}
            >
              Wybierz
            </button>
          )}
          <button
            type="button"
            className="c-icon-mini"
            disabled={index === 0}
            onClick={() => onMove(model.id, -1)}
            title="Przesuń wyżej"
            aria-label="Przesuń wyżej"
          >
            <ArrowUp size={11} />
          </button>
          <button
            type="button"
            className="c-icon-mini"
            disabled={index === totalCount - 1}
            onClick={() => onMove(model.id, 1)}
            title="Przesuń niżej"
            aria-label="Przesuń niżej"
          >
            <ArrowDown size={11} />
          </button>
          <button
            type="button"
            className="c-icon-mini"
            onClick={() => onToggle(model.id)}
            title="Włącz lub wyłącz model"
          >
            {model.enabled ? "Wł." : "Wył."}
          </button>
          {isExhausted && (
            <button
              type="button"
              className="c-icon-mini c-unlock-btn"
              onClick={() => onUnlock(model.id)}
              title="Odblokuj model"
              aria-label="Odblokuj model"
            >
              <RotateCcw size={11} />
            </button>
          )}
          <input
            className="c-limit-input font-mono tabular-nums"
            type="number"
            min={50}
            step={50}
            value={model.tokenLimit}
            onChange={(e) => onChangeLimit(model.id, Math.max(50, Number(e.target.value) || 500))}
            title="Limit tokenów"
          />
        </div>
      </div>
    </div>
  );
}
