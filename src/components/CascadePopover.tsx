import { useMemo, useState } from "react";
import { X } from "lucide-react";
import type { ApiKeys, ModelConfig, ModelFamily, SwitchMode } from "../types";
import { hasKeyForProvider } from "../services/cascade";
import { ModelCard } from "./ModelCard";

interface CascadePopoverProps {
  open: boolean;
  models: ModelConfig[];
  keys: ApiKeys;
  currentModelId: string | null;
  readyCount: number;
  switchMode: SwitchMode;
  onChangeSwitchMode: (mode: SwitchMode) => void;
  onSelectModel: (modelId: string) => void;
  onClose: () => void;
  onMove: (modelId: string, direction: -1 | 1) => void;
  onToggle: (modelId: string) => void;
  onUnlock: (modelId: string) => void;
  onChangeLimit: (modelId: string, limit: number) => void;
  onApplyPreset: (limit: number) => void;
  onApplyDefaults: () => void;
  onResetQuotas: () => void;
  onSyncFree: () => void;
  onOpenKeys: () => void;
}

const FAMILY_FILTERS: Array<"Wszystkie" | ModelFamily> = [
  "Wszystkie",
  "GPT",
  "Claude",
  "Gemini",
  "Inne",
];

export function CascadePopover({
  open,
  models,
  keys,
  currentModelId,
  readyCount,
  switchMode,
  onChangeSwitchMode,
  onSelectModel,
  onClose,
  onMove,
  onToggle,
  onUnlock,
  onChangeLimit,
  onApplyPreset,
  onApplyDefaults,
  onResetQuotas,
  onSyncFree,
  onOpenKeys,
}: CascadePopoverProps) {
  const [familyFilter, setFamilyFilter] = useState<"Wszystkie" | ModelFamily>("Wszystkie");

  const filteredModels = useMemo(() => {
    if (familyFilter === "Wszystkie") return models;
    return models.filter((m) => m.family === familyFilter);
  }, [models, familyFilter]);

  if (!open) return null;

  return (
    <div className="c-cascade-popover">
      <div className="c-popover-head">
        <div>
          <strong>Przełącznik modeli</strong>
          <span className="c-muted-inline"> · {readyCount} gotowych</span>
        </div>
        <div className="c-popover-head-right">
          <div className="c-segmented" role="group" aria-label="Tryb wyboru modelu">
            <button
              type="button"
              className={switchMode === "manual" ? "active" : ""}
              onClick={() => onChangeSwitchMode("manual")}
              title="Używa ręcznie wybranego modelu"
            >
              Wybrany model
            </button>
            <button
              type="button"
              className={switchMode === "cascade" ? "active" : ""}
              onClick={() => onChangeSwitchMode("cascade")}
              title="Automatycznie przełącza na kolejny model po wyczerpaniu limitu"
            >
              Auto-kaskada
            </button>
          </div>
          <button
            type="button"
            className="c-icon-btn"
            onClick={onClose}
            aria-label="Zamknij panel modeli"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="c-filter-row">
        <div className="c-segmented" role="tablist" aria-label="Filtruj według rodziny modeli">
          {FAMILY_FILTERS.map((fam) => (
            <button
              key={fam}
              type="button"
              role="tab"
              aria-selected={familyFilter === fam}
              className={familyFilter === fam ? "active" : ""}
              onClick={() => setFamilyFilter(fam)}
            >
              {fam}
            </button>
          ))}
        </div>
        <button type="button" className="c-text-btn" onClick={onOpenKeys}>
          Klucze API
        </button>
      </div>

      <div className="c-presets">
        <button type="button" onClick={() => onApplyPreset(250)}>
          Test 250 tok
        </button>
        <button type="button" onClick={() => onApplyPreset(5000)}>
          5 tys.
        </button>
        <button type="button" onClick={onApplyDefaults}>
          Domyślne
        </button>
        <button type="button" onClick={onResetQuotas}>
          Reset tokenów
        </button>
        <button type="button" onClick={onSyncFree}>
          Odśwież :free
        </button>
      </div>

      <div className="c-popover-models">
        {filteredModels.map((model) => {
          const globalIndex = models.findIndex((m) => m.id === model.id);
          return (
            <ModelCard
              key={model.id}
              model={model}
              index={globalIndex}
              totalCount={models.length}
              hasKey={hasKeyForProvider(model.provider, keys)}
              isActive={currentModelId === model.id}
              switchMode={switchMode}
              onSelect={onSelectModel}
              onMove={onMove}
              onToggle={onToggle}
              onUnlock={onUnlock}
              onChangeLimit={onChangeLimit}
            />
          );
        })}
      </div>
    </div>
  );
}
