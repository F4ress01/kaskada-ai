import { useMemo, useState } from "react";
import { KeyRound, Search, X } from "lucide-react";
import type { ApiKeys, ModelConfig, ModelFamily, SwitchMode } from "../types";
import { hasKeyForProvider, isModelReady } from "../services/cascade";
import { ModelCard } from "./ModelCard";

interface CascadePopoverProps {
  open: boolean;
  disabled?: boolean;
  models: ModelConfig[];
  keys: ApiKeys;
  currentModelId: string | null;
  switchMode: SwitchMode;
  onChangeSwitchMode: (mode: SwitchMode) => void;
  onSelectModel: (modelId: string) => void;
  onClose: () => void;
  onUnlock: (modelId: string) => void;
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
  disabled = false,
  models,
  keys,
  currentModelId,
  switchMode,
  onChangeSwitchMode,
  onSelectModel,
  onClose,
  onUnlock,
  onOpenKeys,
}: CascadePopoverProps) {
  const [familyFilter, setFamilyFilter] = useState<"Wszystkie" | ModelFamily>("Wszystkie");
  const [query, setQuery] = useState("");

  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = models.filter((m) => {
      if (familyFilter !== "Wszystkie" && m.family !== familyFilter) return false;
      if (q) {
        return (
          m.name.toLowerCase().includes(q) ||
          m.provider.toLowerCase().includes(q) ||
          m.id.toLowerCase().includes(q)
        );
      }
      return true;
    });

    const getPriority = (m: ModelConfig): number => {
      if (isModelReady(m, keys)) return 0;
      if (m.enabled && hasKeyForProvider(m.provider, keys) && m.exhausted) return 1;
      return 2;
    };

    return [...list].sort((a, b) => getPriority(a) - getPriority(b));
  }, [models, keys, familyFilter, query]);

  if (!open) return null;

  return (
    <div className="model-popover" role="dialog" aria-label="Wybór modelu AI">
      <div className="model-popover-head">
        <span className="model-popover-title">Wybierz model</span>
        <div className="model-popover-controls">
          <div className="segmented-control" role="group" aria-label="Tryb przełączania">
            <button
              type="button"
              disabled={disabled}
              className={switchMode === "manual" ? "active" : ""}
              onClick={() => onChangeSwitchMode("manual")}
            >
              Ręczny
            </button>
            <button
              type="button"
              disabled={disabled}
              className={switchMode === "cascade" ? "active" : ""}
              onClick={() => onChangeSwitchMode("cascade")}
              title="Automatycznie przełącza na kolejny model po błędzie limitu"
            >
              Auto-fallback
            </button>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Zamknij wybór modelu"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="model-popover-filters">
        <div className="segmented-control" role="tablist" aria-label="Rodziny modeli">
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

        <div className="popover-search-box">
          <Search size={13} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Szukaj..."
            aria-label="Szukaj modelu"
          />
        </div>
      </div>

      <div className="model-popover-list">
        {filteredModels.length === 0 ? (
          <div className="model-popover-empty">Brak pasujących modeli.</div>
        ) : (
          filteredModels.map((model) => (
            <ModelCard
              key={model.id}
              model={model}
              hasKey={hasKeyForProvider(model.provider, keys)}
              isActive={currentModelId === model.id}
              onSelect={(id) => {
                if (!disabled) onSelectModel(id);
              }}
              onUnlock={(id) => {
                if (!disabled) onUnlock(id);
              }}
            />
          ))
        )}
      </div>

      <div className="model-popover-foot">
        <button type="button" className="text-link-btn" onClick={onOpenKeys}>
          <KeyRound size={13} />
          <span>Zarządzaj kluczami API</span>
        </button>
      </div>
    </div>
  );
}
