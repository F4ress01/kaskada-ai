import { useEffect, useState } from "react";
import { Eye, EyeOff, KeyRound, X } from "lucide-react";
import type { ApiKeys } from "../types";

interface KeysModalProps {
  open: boolean;
  initialKeys: ApiKeys;
  onClose: () => void;
  onSave: (keys: ApiKeys) => void;
  onDetectOllama: () => Promise<void>;
}

interface ProviderFieldConfig {
  key: keyof Omit<ApiKeys, "ollamaEnabled">;
  id: string;
  label: string;
  placeholder: string;
  docsUrl: string;
  group: "primary" | "secondary";
}

const PROVIDER_FIELDS: ProviderFieldConfig[] = [
  {
    key: "openai",
    id: "keyOpenAI",
    label: "OpenAI (GPT-4.1, GPT-4o, o4-mini)",
    placeholder: "sk-proj-...",
    docsUrl: "https://platform.openai.com/api-keys",
    group: "primary",
  },
  {
    key: "anthropic",
    id: "keyAnthropic",
    label: "Anthropic (Claude Sonnet 4, 3.7 Sonnet, 3.5 Haiku)",
    placeholder: "sk-ant-...",
    docsUrl: "https://console.anthropic.com/settings/keys",
    group: "primary",
  },
  {
    key: "gemini",
    id: "keyGemini",
    label: "Google Gemini (AI Studio)",
    placeholder: "AIza...",
    docsUrl: "https://aistudio.google.com/app/apikey",
    group: "primary",
  },
  {
    key: "groq",
    id: "keyGroq",
    label: "Groq",
    placeholder: "gsk_...",
    docsUrl: "https://console.groq.com/keys",
    group: "secondary",
  },
  {
    key: "openrouter",
    id: "keyOpenRouter",
    label: "OpenRouter (:free i płatne)",
    placeholder: "sk-or-v1-...",
    docsUrl: "https://openrouter.ai/keys",
    group: "secondary",
  },
  {
    key: "nvidia",
    id: "keyNvidia",
    label: "NVIDIA NIM",
    placeholder: "nvapi-...",
    docsUrl: "https://build.nvidia.com/settings/api-keys",
    group: "secondary",
  },
  {
    key: "mistral",
    id: "keyMistral",
    label: "Mistral AI",
    placeholder: "...",
    docsUrl: "https://console.mistral.ai/api-keys",
    group: "secondary",
  },
];

export function KeysModal({
  open,
  initialKeys,
  onClose,
  onSave,
  onDetectOllama,
}: KeysModalProps) {
  const [draft, setDraft] = useState<ApiKeys>(initialKeys);
  const [ollamaStatus, setOllamaStatus] = useState("");
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (open) {
      setDraft(initialKeys);
      setOllamaStatus("");
      setRevealed({});
    }
  }, [open, initialKeys]);

  if (!open) return null;

  const handleDetectOllama = async () => {
    setOllamaStatus("Sprawdzanie localhost:11434...");
    try {
      await onDetectOllama();
      setDraft((d) => ({ ...d, ollamaEnabled: true }));
      setOllamaStatus("Wykryto modele Ollama i dodano je do listy.");
    } catch (err) {
      setOllamaStatus(err instanceof Error ? err.message : "Brak połączenia z Ollamą");
    }
  };

  const toggleReveal = (key: string) => {
    setRevealed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const renderField = (item: ProviderFieldConfig) => {
    const isVisible = Boolean(revealed[item.key]);
    const val = draft[item.key];
    return (
      <div className="field" key={item.id}>
        <label htmlFor={item.id}>
          <span>{item.label}</span>
          <a href={item.docsUrl} target="_blank" rel="noreferrer">
            Pobierz klucz ↗
          </a>
        </label>
        <div className="field-input-wrap">
          <input
            id={item.id}
            type={isVisible ? "text" : "password"}
            placeholder={item.placeholder}
            value={val}
            autoComplete="off"
            onChange={(e) => setDraft({ ...draft, [item.key]: e.target.value })}
          />
          <button
            type="button"
            className="field-eye-btn"
            onClick={() => toggleReveal(item.key)}
            aria-label={isVisible ? "Ukryj klucz" : "Pokaż klucz"}
            title={isVisible ? "Ukryj klucz" : "Pokaż klucz"}
          >
            {isVisible ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="keys-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head-row">
          <div className="modal-title-group">
            <KeyRound size={18} />
            <h2 id="keys-modal-title">Klucze API użytkownika</h2>
          </div>
          <button
            type="button"
            className="c-icon-btn"
            onClick={onClose}
            aria-label="Zamknij okno kluczy"
          >
            <X size={16} />
          </button>
        </div>

        <p className="modal-desc">
          Twoje klucze są zapisywane lokalnie w przeglądarce (<code>localStorage</code>) i
          przekazywane wyłącznie bezpośrednio do wybranego dostawcy podczas rozmowy. Serwer nie
          zapisuje kluczy.
        </p>

        <div className="modal-section-title">Główni dostawcy (GPT, Claude, Gemini)</div>
        {PROVIDER_FIELDS.filter((f) => f.group === "primary").map(renderField)}

        <div className="modal-section-title" style={{ marginTop: 16 }}>
          Pozostali dostawcy (darmowe pule i lokalne AI)
        </div>
        {PROVIDER_FIELDS.filter((f) => f.group === "secondary").map(renderField)}

        <div className="ollama-box">
          <label className="ollama-check">
            <input
              type="checkbox"
              checked={draft.ollamaEnabled}
              onChange={(e) => setDraft({ ...draft, ollamaEnabled: e.target.checked })}
            />
            <span>Włącz lokalną Ollamę (localhost:11434, bez klucza i limitów)</span>
          </label>
          <button type="button" className="btn btn-sm" onClick={() => void handleDetectOllama()}>
            Wykryj modele Ollama
          </button>
          {ollamaStatus && <div className="ollama-status">{ollamaStatus}</div>}
        </div>

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Anuluj
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() =>
              onSave({
                openai: draft.openai.trim(),
                anthropic: draft.anthropic.trim(),
                gemini: draft.gemini.trim(),
                groq: draft.groq.trim(),
                openrouter: draft.openrouter.trim(),
                nvidia: draft.nvidia.trim(),
                mistral: draft.mistral.trim(),
                ollamaEnabled: draft.ollamaEnabled,
              })
            }
          >
            Zapisz konfigurację
          </button>
        </div>
      </div>
    </div>
  );
}
