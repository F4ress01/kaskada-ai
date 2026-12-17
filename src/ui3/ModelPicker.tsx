import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, KeyRound, SlidersHorizontal } from "lucide-react";
import { CascadePopover } from "../components/CascadePopover";
import { hasKeyForProvider, isExhausted } from "../services/cascade";
import type { AppController } from "../hooks/useAppController";
import type { ModelConfig } from "../types";
import { createCustomModel, swapModels } from "../utils/models";
import { monthKey } from "../utils/usage";
import { BrokenBadge, FreeBadge, PaidBadge } from "./Bits";
import { useDismiss } from "./useDismiss";

export function ModelPicker({ app }: { app: AppController }) {
  const {
    models, setModels, keys, serverGeminiReady, modelIssues, brokenModelIds, currentModel,
    switchMode, setSwitchMode, isBusy, usage, modelMenuOpen, setModelMenuOpen,
    scheduleCloudPrefSync, handleSelectModel, handleUnlockModel, handleFetchModels,
    openAccountSettings, showToast,
  } = app;
  const ref = useRef<HTMLDivElement | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const close = () => setModelMenuOpen(false);
  useEffect(() => {
    const open = () => setModelMenuOpen(true);
    window.addEventListener("kaskada:picker", open);
    return () => window.removeEventListener("kaskada:picker", open);
  }, [setModelMenuOpen]);
  useDismiss(ref, modelMenuOpen && !advanced, close);

  const families = Array.from(new Set(models.filter((m) => m.enabled).map((m) => m.family || "Inne")));
  const auto = switchMode === "cascade";

  const row = (m: ModelConfig) => {
    const hasKey = hasKeyForProvider(m.provider, keys, serverGeminiReady);
    const brokenReason = modelIssues[m.id];
    const limited = hasKey && isExhausted(m);
    const active = currentModel?.id === m.id;
    return (
      <div key={m.id} className={`k-pick-row ${active ? "is-active" : ""}`}>
        <button
          type="button"
          className="k-pick-main"
          disabled={isBusy}
          title={brokenReason}
          onClick={() => {
            if (brokenReason) {
              showToast(`${m.name}: ${brokenReason}`, "warn");
              return;
            }
            if (!hasKey) {
              close();
              openAccountSettings("keys");
            } else if (!limited) handleSelectModel(m.id);
          }}
        >
          <span className="k-pick-name">{m.name}</span>
          <PaidBadge model={m} />
          <FreeBadge model={m} />
          <BrokenBadge reason={brokenReason} />
          <span className="k-pick-state">
            {brokenReason ? (
              active ? <Check size={14} /> : null
            ) : !hasKey ? (
              <>
                <KeyRound size={12} /> dodaj klucz
              </>
            ) : limited ? (
              "limit"
            ) : active ? (
              <Check size={14} />
            ) : null}
          </span>
        </button>
        {!brokenReason && limited && (
          <button type="button" className="k-link" onClick={() => handleUnlockModel(m.id)}>
            Odblokuj
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="k-picker" ref={ref}>
      <button
        type="button"
        className="k-chip"
        disabled={isBusy}
        aria-haspopup="listbox"
        aria-expanded={modelMenuOpen}
        onClick={() => setModelMenuOpen(!modelMenuOpen)}
      >
        <span className="k-chip-name">{currentModel ? currentModel.name : "Wybierz model"}</span>
        {currentModel && <PaidBadge model={currentModel} />}
        {currentModel && <FreeBadge model={currentModel} />}
        {currentModel && <BrokenBadge reason={modelIssues[currentModel.id]} />}
        <ChevronDown size={14} />
      </button>

      {modelMenuOpen && !isBusy && (
        <div className="k-menu k-picker-menu" role="listbox" aria-label="Wybór modelu">
          <label className="k-switch-row">
            <span>
              Przełączaj automatycznie
              <small>Gdy model osiągnie limit, użyję następnego z listy.</small>
            </span>
            <input
              type="checkbox"
              checked={auto}
              onChange={(e) => {
                const next = e.target.checked ? "cascade" : "manual";
                setSwitchMode(next);
                scheduleCloudPrefSync({ switchMode: next });
              }}
            />
          </label>
          <div className="k-pick-scroll">
            {families.map((fam) => (
              <div key={fam}>
                <div className="k-menu-label">{fam}</div>
                {models.filter((m) => m.enabled && (m.family || "Inne") === fam).map(row)}
              </div>
            ))}
          </div>
          <button
            type="button"
            className="k-menu-item k-menu-foot"
            onClick={() => {
              setAdvanced(true);
            }}
          >
            <SlidersHorizontal size={14} /> Zarządzaj listą modeli
          </button>
        </div>
      )}

      {advanced && (
        <div className="k-overlay" onMouseDown={() => setAdvanced(false)}>
          <div className="k-adv" onMouseDown={(e) => e.stopPropagation()}>
            <CascadePopover
              open
              disabled={isBusy}
              models={models}
              keys={keys}
              serverGeminiReady={serverGeminiReady}
              modelIssues={modelIssues}
              brokenModelIds={brokenModelIds}
              currentModelId={currentModel?.id ?? null}
              switchMode={switchMode}
              onChangeSwitchMode={(mode) => {
                setSwitchMode(mode);
                scheduleCloudPrefSync({ switchMode: mode });
              }}
              onSelectModel={(id) => {
                handleSelectModel(id);
                setAdvanced(false);
              }}
              onClose={() => setAdvanced(false)}
              onUnlock={handleUnlockModel}
              onMove={(a, b) => setModels((prev) => swapModels(prev, a, b))}
              onFetchModels={handleFetchModels}
              onAddModel={({ provider, id }) =>
                setModels((prev) => (prev.some((m) => m.id === id) ? prev : [...prev, createCustomModel(provider, id)]))
              }
              onRemoveModel={(id) => setModels((prev) => prev.filter((m) => m.id !== id))}
              monthUsage={usage[monthKey()]}
              onOpenKeys={() => {
                setAdvanced(false);
                close();
                openAccountSettings("keys");
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
