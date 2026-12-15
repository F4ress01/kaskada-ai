import { useMemo, useState } from "react";
import { ChevronDown, ChevronUp, KeyRound, Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import type { ApiKeys, ModelConfig, ModelFamily, ProviderType, SwitchMode } from "../types";
import type { MonthUsage } from "../utils/usage";
import { formatUsdPln } from "../utils/cost";
import { hasKeyForProvider, isExhausted, isModelReady } from "../services/cascade";
import { ModelCard } from "./ModelCard";

interface CascadePopoverProps {
  open: boolean;
  disabled?: boolean;
  models: ModelConfig[];
  keys: ApiKeys;
  serverGeminiReady?: boolean;
  modelIssues?: Record<string, string>;
  brokenModelIds?: ReadonlySet<string>;
  currentModelId: string | null;
  switchMode: SwitchMode;
  onChangeSwitchMode: (mode: SwitchMode) => void;
  onSelectModel: (modelId: string) => void;
  onClose: () => void;
  onUnlock: (modelId: string) => void;
  onOpenKeys: () => void;
  onMove: (firstId: string, secondId: string) => void;
  onFetchModels: () => Promise<AvailableModel[]>;
  onAddModel: (model: AvailableModel) => void;
  onRemoveModel: (modelId: string) => void;
  monthUsage?: MonthUsage;
}

export interface AvailableModel {
  provider: ProviderType;
  id: string;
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
  serverGeminiReady = false,
  modelIssues,
  brokenModelIds,
  currentModelId,
  switchMode,
  onChangeSwitchMode,
  onSelectModel,
  onClose,
  onUnlock,
  onOpenKeys,
  onMove,
  onFetchModels,
  onAddModel,
  onRemoveModel,
  monthUsage,
}: CascadePopoverProps) {
  const [available, setAvailable] = useState<AvailableModel[] | null>(null);
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState("");
  const [familyFilter, setFamilyFilter] = useState<"Wszystkie" | ModelFamily>("Wszystkie");
  const [query, setQuery] = useState("");

  const priorityOf = (m: ModelConfig): number => {
    if (isModelReady(m, keys, serverGeminiReady, brokenModelIds)) return 0;
    if (
      m.enabled &&
      hasKeyForProvider(m.provider, keys, serverGeminiReady) &&
      isExhausted(m) &&
      !brokenModelIds?.has(m.id)
    ) {
      return 1;
    }
    if (brokenModelIds?.has(m.id)) return 3;
    return 2;
  };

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

    return [...list].sort((a, b) => priorityOf(a) - priorityOf(b));
  }, [models, keys, serverGeminiReady, brokenModelIds, familyFilter, query]);

  if (!open) return null;

  const canReorder = !query.trim() && familyFilter === "Wszystkie" && !disabled;
  const present = new Set(models.map((m) => m.id));
  const q = query.trim().toLowerCase();
  const candidates = (available ?? []).filter(
    (m) => !present.has(m.id) && `${m.provider} ${m.id}`.toLowerCase().includes(q)
  );

  const handleFetch = async () => {
    setFetching(true);
    setFetchError("");
    try {
      setAvailable(await onFetchModels());
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : "Nie udało się pobrać modeli.");
    } finally {
      setFetching(false);
    }
  };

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
          filteredModels.map((model, index) => {
            const above = filteredModels[index - 1];
            const below = filteredModels[index + 1];
            return (
              <div key={model.id} className="flex items-center gap-1">
                <div className="flex-1 min-w-0">
                  <ModelCard
                    model={model}
                    hasKey={hasKeyForProvider(model.provider, keys, serverGeminiReady)}
                    isActive={currentModelId === model.id}
                    issueReason={modelIssues?.[model.id]}
                    onSelect={(id) => {
                      if (!disabled) onSelectModel(id);
                    }}
                    onUnlock={(id) => {
                      if (!disabled) onUnlock(id);
                    }}
                  />
                </div>
                {canReorder && (
                  <div className="flex flex-col shrink-0">
                    <button
                      type="button"
                      className="icon-btn-xs"
                      disabled={!above || priorityOf(above) !== priorityOf(model)}
                      onClick={() => above && onMove(model.id, above.id)}
                      aria-label={`Przesuń ${model.name} wyżej w kaskadzie`}
                      title="Wyżej w kaskadzie"
                    >
                      <ChevronUp size={12} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn-xs"
                      disabled={!below || priorityOf(below) !== priorityOf(model)}
                      onClick={() => below && onMove(model.id, below.id)}
                      aria-label={`Przesuń ${model.name} niżej w kaskadzie`}
                      title="Niżej w kaskadzie"
                    >
                      <ChevronDown size={12} />
                    </button>
                  </div>
                )}
                {model.custom && !disabled && (
                  <button
                    type="button"
                    className="icon-btn-xs is-danger"
                    onClick={() => onRemoveModel(model.id)}
                    aria-label={`Usuń ${model.name} z listy`}
                    title="Usuń z listy"
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>

      {(available || fetchError) && (
        <div className="max-h-32 overflow-y-auto px-3 py-2 border-t border-[var(--border)] text-xs font-mono">
          {fetchError && <p className="gh-text-danger">{fetchError}</p>}
          {available && candidates.length === 0 && <p>Brak nowych modeli dla tego wyszukiwania.</p>}
          {candidates.slice(0, 50).map((m) => (
            <button
              key={`${m.provider}:${m.id}`}
              type="button"
              className="w-full flex items-center gap-1.5 py-0.5 text-left hover:text-[var(--text)] text-[var(--text-muted)]"
              onClick={() => onAddModel(m)}
            >
              <Plus size={11} className="shrink-0" />
              <span className="truncate">
                {m.provider} · {m.id}
              </span>
            </button>
          ))}
          {candidates.length > 50 && <p>… i {candidates.length - 50} więcej — zawęź wyszukiwanie.</p>}
        </div>
      )}

      <div className="model-popover-foot">
        <button type="button" className="text-link-btn" onClick={() => void handleFetch()} disabled={fetching}>
          <RefreshCw size={13} className={fetching ? "animate-spin" : ""} />
          <span>Pobierz modele z API</span>
        </button>
        {monthUsage && (
          <span
            className="text-[11px] text-[var(--text-muted)]"
            title={`Szacunek z tej przeglądarki. Odpowiedzi bez cennika: ${monthUsage.unpriced}.`}
          >
            Ten miesiąc: {monthUsage.usd > 0 ? formatUsdPln(monthUsage.usd) : "$0.00"}
            {monthUsage.unpriced > 0 ? " + nieznane" : ""}
          </span>
        )}
        <button type="button" className="text-link-btn" onClick={onOpenKeys}>
          <KeyRound size={13} />
          <span>Zarządzaj kluczami API</span>
        </button>
      </div>
    </div>
  );
}
