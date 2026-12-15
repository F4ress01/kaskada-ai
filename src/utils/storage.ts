import { DEFAULT_MODELS } from "../data/models";
import { mergeSavedModels } from "./models";
import type {
  ApiKeys,
  ChatMessage,
  ChatThread,
  ModelConfig,
  SwitchMode,
  SystemPromptPreset,
  ThreadGroup,
} from "../types";

import {
  DEVICE_KEY_STORAGE_NAME,
  hashOwnerId,
  isHashedOwnerId,
  openLocal,
  sealLocal,
} from "./crypto";

const KEYS_STORAGE = "cascade_ts_api_keys_v2";
const MODELS_STORAGE = "cascade_ts_models_v3";
const SYSTEM_PROMPT_STORAGE = "cascade_ts_system_prompt_v2";
const THREADS_STORAGE = "cascade_ts_threads_v1";
const GROUPS_STORAGE = "cascade_ts_groups_v1";
const PRESETS_STORAGE = "cascade_ts_presets_v1";
const SWITCH_MODE_STORAGE = "cascade_ts_switch_mode_v1";
const SELECTED_MODEL_STORAGE = "cascade_ts_selected_model_v1";
const COMPARE_MODELS_STORAGE = "cascade_ts_compare_models_v1";
const PROFILE_NAME_STORAGE = "cascade_profile_name_v1";
const PROFILE_PHOTO_STORAGE = "cascade_profile_photo_v1";
const ACTIVE_GITHUB_REPO_STORAGE = "kaskada_active_github_repo";
const GITHUB_AUTO_APPROVE_STORAGE = "kaskada_github_auto_approve_v1";

export const BUILT_IN_PRESETS: SystemPromptPreset[] = [
  {
    id: "builtin-concise-pl",
    title: "Zwięzły ekspert PL",
    prompt:
      "Odpowiadaj po polsku, konkretnie i rzeczowo. Unikaj zbędnych wstępów; używaj krótkich list i bloków kodu tam, gdzie to ułatwia odbiór.",
    isBuiltIn: true,
    updatedAt: 0,
  },
  {
    id: "builtin-code-review",
    title: "Code Review (Senior)",
    prompt:
      "Przeanalizuj kod jak doświadczony inżynier. Wskaż błędy logiczne, ryzyka bezpieczeństwa, problemy z wydajnością i zaproponuj czyste poprawki.",
    isBuiltIn: true,
    updatedAt: 0,
  },
  {
    id: "builtin-translator",
    title: "Tłumacz techniczny",
    prompt:
      "Tłumacz precyzyjnie z zachowaniem terminologii technicznej. Zachowaj oryginalne nazwy identyfikatorów, komend i fragmentów kodu.",
    isBuiltIn: true,
    updatedAt: 0,
  },
];

export function emptyApiKeys(): ApiKeys {
  return {
    openai: "",
    anthropic: "",
    gemini: "",
    groq: "",
    openrouter: "",
    nvidia: "",
    mistral: "",
    ollamaEnabled: false,
  };
}

export function loadKeys(): ApiKeys {
  const empty = emptyApiKeys();
  try {
    const raw = localStorage.getItem(KEYS_STORAGE);
    if (!raw) return empty;
    const decrypted = openLocal(raw, KEYS_STORAGE);
    if (!decrypted) return empty;
    const parsed = JSON.parse(decrypted) as Partial<ApiKeys>;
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
    return empty;
  }
}

export function saveKeys(keys: ApiKeys): void {
  localStorage.setItem(KEYS_STORAGE, sealLocal(JSON.stringify(keys), KEYS_STORAGE));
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

export function loadModels(): ModelConfig[] {
  try {
    const raw = localStorage.getItem(MODELS_STORAGE);
    if (raw) {
      return mergeSavedModels(JSON.parse(raw) as ModelConfig[]);
    }
  } catch {
    // fallback
  }
  return structuredClone(DEFAULT_MODELS);
}

export function saveModels(models: ModelConfig[]): void {
  localStorage.setItem(MODELS_STORAGE, JSON.stringify(models));
}

export function loadSystemPrompt(): string {
  const raw = localStorage.getItem(SYSTEM_PROMPT_STORAGE);
  return raw ? openLocal(raw, SYSTEM_PROMPT_STORAGE) : "";
}

export function saveSystemPrompt(prompt: string): void {
  if (!prompt) {
    localStorage.removeItem(SYSTEM_PROMPT_STORAGE);
    return;
  }
  localStorage.setItem(SYSTEM_PROMPT_STORAGE, sealLocal(prompt, SYSTEM_PROMPT_STORAGE));
}

export function loadProfileName(): string {
  const raw = localStorage.getItem(PROFILE_NAME_STORAGE);
  return (raw ? openLocal(raw, PROFILE_NAME_STORAGE) : "") || "Użytkownik";
}

export function saveProfileName(name: string): void {
  localStorage.setItem(PROFILE_NAME_STORAGE, sealLocal(name, PROFILE_NAME_STORAGE));
}

export function loadProfilePhoto(): string {
  const raw = localStorage.getItem(PROFILE_PHOTO_STORAGE);
  return raw ? openLocal(raw, PROFILE_PHOTO_STORAGE) : "";
}

export function saveProfilePhoto(photoUrl: string): void {
  try {
    if (!photoUrl) {
      localStorage.removeItem(PROFILE_PHOTO_STORAGE);
      return;
    }
    localStorage.setItem(PROFILE_PHOTO_STORAGE, sealLocal(photoUrl, PROFILE_PHOTO_STORAGE));
  } catch {
    // ignore localStorage quota errors
  }
}

export function loadActiveGithubRepo(): string {
  if (typeof localStorage === "undefined") return "";
  const raw = localStorage.getItem(ACTIVE_GITHUB_REPO_STORAGE);
  return raw ? openLocal(raw, ACTIVE_GITHUB_REPO_STORAGE) : "";
}

export function saveActiveGithubRepo(repo: string): void {
  if (typeof localStorage === "undefined") return;
  if (!repo) {
    localStorage.removeItem(ACTIVE_GITHUB_REPO_STORAGE);
    return;
  }
  localStorage.setItem(ACTIVE_GITHUB_REPO_STORAGE, sealLocal(repo, ACTIVE_GITHUB_REPO_STORAGE));
}

export function loadGithubAutoApprove(): boolean {
  if (typeof localStorage === "undefined") return false;
  return localStorage.getItem(GITHUB_AUTO_APPROVE_STORAGE) === "1";
}

export function saveGithubAutoApprove(enabled: boolean): void {
  if (typeof localStorage === "undefined") return;
  if (enabled) {
    localStorage.setItem(GITHUB_AUTO_APPROVE_STORAGE, "1");
  } else {
    localStorage.removeItem(GITHUB_AUTO_APPROVE_STORAGE);
  }
}

const CLIPPED_MARK = "\n[...plik ucięty przy zapisie — nie nadpisuj go na podstawie tej kopii...]";

export function clampAttachmentText(text: string, maxLen: number): string {
  return text.length <= maxLen ? text : text.slice(0, maxLen - CLIPPED_MARK.length) + CLIPPED_MARK;
}

const DATA_OWNER_STORAGE = "cascade_data_owner_v1";
const KEEP_ON_CLEAR = new Set(["cascade_theme_v1", "kaskada_ui_v1", DEVICE_KEY_STORAGE_NAME]);

/** Usuwa z przeglądarki wszystko, co należy do użytkownika (klucze, token, czaty). */
export function clearUserData(): void {
  Object.keys(localStorage)
    .filter((k) => /^(cascade|kaskada)_/.test(k) && !KEEP_ON_CLEAR.has(k))
    .forEach((k) => localStorage.removeItem(k));
}

/** Zwraca true, gdy wyczyszczono dane poprzedniego konta (trzeba przeładować stronę). */
export function claimLocalData(uid: string): boolean {
  const hashedUid = hashOwnerId(uid);
  const owner = localStorage.getItem(DATA_OWNER_STORAGE);
  const matchesExisting =
    !owner || (isHashedOwnerId(owner) ? owner === hashedUid : owner === uid);
  const foreign = Boolean(owner && !matchesExisting);
  if (foreign) clearUserData();
  localStorage.setItem(DATA_OWNER_STORAGE, hashedUid);
  return foreign;
}

export function sanitizeMessagesForLocalStorage(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((msg) => ({
    ...msg,
    streaming: false,
    attachments: msg.attachments?.map((att) => ({
      ...att,
      // Avoid exceeding browser localStorage quota with multi-MB image data URLs
      dataUrl: att.dataUrl && att.dataUrl.length <= 120_000 ? att.dataUrl : undefined,
      textContent: att.textContent && clampAttachmentText(att.textContent, 16_000),
    })),
  }));
}

export function loadThreads(): ChatThread[] {
  try {
    const raw = localStorage.getItem(THREADS_STORAGE);
    if (raw) {
      const decrypted = openLocal(raw, THREADS_STORAGE);
      if (!decrypted) return [];
      const parsed = JSON.parse(decrypted) as Array<Partial<ChatThread>>;
      return parsed.map((thread) => ({
        id: String(thread.id || ""),
        title: String(thread.title || "Rozmowa"),
        groupId: typeof thread.groupId === "string" ? thread.groupId : "",
        updatedAt: typeof thread.updatedAt === "number" ? thread.updatedAt : Date.now(),
        messagesLoaded: true,
        messages: Array.isArray(thread.messages)
          ? thread.messages.map((msg) =>
              msg.meta
                ? {
                    ...msg,
                    streaming: false,
                    meta: {
                      ...msg.meta,
                      tokens: typeof msg.meta.tokens === "number" ? msg.meta.tokens : null,
                      inputTokens:
                        typeof msg.meta.inputTokens === "number" ? msg.meta.inputTokens : null,
                      outputTokens:
                        typeof msg.meta.outputTokens === "number" ? msg.meta.outputTokens : null,
                    },
                  }
                : { ...msg, streaming: false }
            )
          : [],
      }));
    }
  } catch {
    // fallback
  }
  return [];
}

export function saveThreads(threads: ChatThread[]): void {
  try {
    const compact = threads.map((t) => ({
      id: t.id,
      title: t.title,
      groupId: t.groupId || "",
      updatedAt: t.updatedAt,
      messages: sanitizeMessagesForLocalStorage(t.messages),
    }));
    localStorage.setItem(THREADS_STORAGE, sealLocal(JSON.stringify(compact), THREADS_STORAGE));
  } catch {
    // Ignore localStorage quota overflow
  }
}

export function loadGroups(): ThreadGroup[] {
  try {
    const raw = localStorage.getItem(GROUPS_STORAGE);
    if (raw) {
      const decrypted = openLocal(raw, GROUPS_STORAGE);
      if (!decrypted) return [];
      const parsed = JSON.parse(decrypted) as ThreadGroup[];
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch {
    // fallback
  }
  return [];
}

export function saveGroups(groups: ThreadGroup[]): void {
  localStorage.setItem(GROUPS_STORAGE, sealLocal(JSON.stringify(groups), GROUPS_STORAGE));
}

export function loadCustomPresets(): SystemPromptPreset[] {
  try {
    const raw = localStorage.getItem(PRESETS_STORAGE);
    if (raw) {
      const decrypted = openLocal(raw, PRESETS_STORAGE);
      if (!decrypted) return [];
      const parsed = JSON.parse(decrypted) as SystemPromptPreset[];
      return Array.isArray(parsed) ? parsed.filter((p) => !p.isBuiltIn) : [];
    }
  } catch {
    // fallback
  }
  return [];
}

export function saveCustomPresets(presets: SystemPromptPreset[]): void {
  const filtered = presets.filter((p) => !p.isBuiltIn);
  localStorage.setItem(
    PRESETS_STORAGE,
    sealLocal(JSON.stringify(filtered), PRESETS_STORAGE)
  );
}

export function loadSwitchMode(): SwitchMode {
  const saved = localStorage.getItem(SWITCH_MODE_STORAGE);
  return saved === "cascade" ? "cascade" : "manual";
}

export function saveSwitchMode(mode: SwitchMode): void {
  localStorage.setItem(SWITCH_MODE_STORAGE, mode);
}

export function loadSelectedModelId(): string | null {
  const saved = localStorage.getItem(SELECTED_MODEL_STORAGE);
  if (!saved || saved.startsWith("demo-")) return null;
  return saved;
}

export function saveSelectedModelId(id: string | null): void {
  if (id) {
    localStorage.setItem(SELECTED_MODEL_STORAGE, id);
  } else {
    localStorage.removeItem(SELECTED_MODEL_STORAGE);
  }
}

export function loadCompareModelIds(): string[] {
  try {
    const raw = localStorage.getItem(COMPARE_MODELS_STORAGE);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string").slice(0, 3)
      : [];
  } catch {
    return [];
  }
}

export function saveCompareModelIds(ids: string[]): void {
  localStorage.setItem(COMPARE_MODELS_STORAGE, JSON.stringify(ids.slice(0, 3)));
}
