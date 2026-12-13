import { DEFAULT_MODELS, DEMO_MODELS } from "../data/models";
import type { ApiKeys, ChatThread, ModelConfig, SwitchMode } from "../types";

const KEYS_STORAGE = "cascade_ts_api_keys_v2";
const MODELS_STORAGE = "cascade_ts_models_v2";
const DEMO_FLAG_STORAGE = "cascade_ts_demo_mode_v2";
const SYSTEM_PROMPT_STORAGE = "cascade_ts_system_prompt_v2";
const THREADS_STORAGE = "cascade_ts_threads_v1";
const SWITCH_MODE_STORAGE = "cascade_ts_switch_mode_v1";
const SELECTED_MODEL_STORAGE = "cascade_ts_selected_model_v1";

export function loadKeys(): ApiKeys {
  const emptyKeys: ApiKeys = {
    openai: "",
    anthropic: "",
    gemini: "",
    groq: "",
    openrouter: "",
    nvidia: "",
    mistral: "",
    ollamaEnabled: false,
  };
  try {
    const raw = localStorage.getItem(KEYS_STORAGE);
    if (!raw) return emptyKeys;
    const parsed = JSON.parse(raw) as Partial<ApiKeys>;
    return {
      openai: parsed.openai || "",
      anthropic: parsed.anthropic || "",
      gemini: parsed.gemini || "",
      groq: parsed.groq || "",
      openrouter: parsed.openrouter || "",
      nvidia: parsed.nvidia || "",
      mistral: parsed.mistral || "",
      ollamaEnabled: Boolean(parsed.ollamaEnabled),
    };
  } catch {
    return emptyKeys;
  }
}

export function saveKeys(keys: ApiKeys): void {
  localStorage.setItem(KEYS_STORAGE, JSON.stringify(keys));
}

export function hasAnyConfiguredProvider(keys: ApiKeys): boolean {
  return Boolean(
    keys.openai ||
      keys.anthropic ||
      keys.gemini ||
      keys.groq ||
      keys.openrouter ||
      keys.nvidia ||
      keys.mistral ||
      keys.ollamaEnabled
  );
}

export function loadDemoMode(keys: ApiKeys): boolean {
  const saved = localStorage.getItem(DEMO_FLAG_STORAGE);
  if (saved !== null) return saved === "true";
  return !hasAnyConfiguredProvider(keys);
}

export function saveDemoMode(enabled: boolean): void {
  localStorage.setItem(DEMO_FLAG_STORAGE, String(enabled));
}

export function loadRealModels(): ModelConfig[] {
  try {
    const raw = localStorage.getItem(MODELS_STORAGE);
    if (raw) {
      const saved = JSON.parse(raw) as ModelConfig[];
      const savedById = new Map(saved.map((m) => [m.id, m]));
      const merged: ModelConfig[] = saved.map((m) => {
        const def = DEFAULT_MODELS.find((d) => d.id === m.id);
        return {
          ...m,
          family: m.family || def?.family || "Inne",
        };
      });
      // Ensure newly added GPT / Claude / Gemini defaults are appended if missing
      for (const def of DEFAULT_MODELS) {
        if (!savedById.has(def.id)) {
          merged.push(structuredClone(def));
        }
      }
      return merged;
    }
  } catch {
    // fallback to defaults
  }
  return structuredClone(DEFAULT_MODELS);
}

export function saveRealModels(models: ModelConfig[]): void {
  localStorage.setItem(MODELS_STORAGE, JSON.stringify(models));
}

export function createDemoModels(): ModelConfig[] {
  return structuredClone(DEMO_MODELS);
}

export function loadSystemPrompt(): string {
  return localStorage.getItem(SYSTEM_PROMPT_STORAGE) || "";
}

export function saveSystemPrompt(prompt: string): void {
  localStorage.setItem(SYSTEM_PROMPT_STORAGE, prompt);
}

export function loadThreads(): ChatThread[] {
  try {
    const raw = localStorage.getItem(THREADS_STORAGE);
    if (raw) return JSON.parse(raw) as ChatThread[];
  } catch {
    // fallback
  }
  return [];
}

export function saveThreads(threads: ChatThread[]): void {
  localStorage.setItem(THREADS_STORAGE, JSON.stringify(threads));
}

export function loadSwitchMode(): SwitchMode {
  const saved = localStorage.getItem(SWITCH_MODE_STORAGE);
  return saved === "cascade" ? "cascade" : "manual";
}

export function saveSwitchMode(mode: SwitchMode): void {
  localStorage.setItem(SWITCH_MODE_STORAGE, mode);
}

export function loadSelectedModelId(): string | null {
  return localStorage.getItem(SELECTED_MODEL_STORAGE) || null;
}

export function saveSelectedModelId(id: string | null): void {
  if (id) {
    localStorage.setItem(SELECTED_MODEL_STORAGE, id);
  } else {
    localStorage.removeItem(SELECTED_MODEL_STORAGE);
  }
}
