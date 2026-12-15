export type ProviderType =
  | "openai"
  | "anthropic"
  | "gemini"
  | "groq"
  | "openrouter"
  | "nvidia"
  | "mistral"
  | "ollama";

export type ModelFamily = "GPT" | "Claude" | "Gemini" | "Inne";

export type SwitchMode = "manual" | "cascade";

export interface ApiKeys {
  openai: string;
  anthropic: string;
  gemini: string;
  groq: string;
  openrouter: string;
  nvidia: string;
  mistral: string;
  ollamaEnabled: boolean;
}

export interface ModelConfig {
  id: string;
  name: string;
  provider: ProviderType;
  family: ModelFamily;
  note: string;
  usedTokens: number;
  unknownTokenResponses: number;
  exhausted: boolean;
  exhaustReason: string;
  retryAt?: number;
  custom?: boolean;
  enabled: boolean;
  inputPer1MUsd?: number | null;
  outputPer1MUsd?: number | null;
  isFree?: boolean;
  /** false = model tekstowy (obrazy są pomijane); brak pola = zakładamy, że obrazy działają. */
  vision?: boolean;
  /** Wyższa stawka, gdy prompt przekracza longPromptTokens (np. Claude Haiku 5.5). */
  longPromptTokens?: number;
  longInputPer1MUsd?: number;
  longOutputPer1MUsd?: number;
}

export type AttachmentKind = "image" | "text";

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  kind: AttachmentKind;
  size: number;
  dataUrl?: string;
  textContent?: string;
}

export type ChatMessageKind =
  | "user"
  | "assistant"
  | "assistant-compare"
  | "system-switch"
  | "system-error";

export interface MessageMeta {
  modelName: string;
  provider: ProviderType;
  tokens: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  ms: number;
}

export interface ComparisonEntry {
  id: string;
  modelId: string;
  modelName: string;
  provider: ProviderType;
  content: string;
  streaming?: boolean;
  startedAt?: number;
  error?: string;
  meta?: MessageMeta;
}

export interface ChatMessage {
  id: string;
  kind: ChatMessageKind;
  content: string;
  streaming?: boolean;
  streamingModelName?: string;
  streamingProvider?: ProviderType;
  streamingStartedAt?: number;
  meta?: MessageMeta;
  attachments?: ChatAttachment[];
  comparisons?: ComparisonEntry[];
  selectedCompareId?: string;
}

export interface ThreadGroup {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface SystemPromptPreset {
  id: string;
  title: string;
  prompt: string;
  isBuiltIn?: boolean;
  updatedAt: number;
}

export interface ChatThread {
  id: string;
  title: string;
  groupId: string;
  updatedAt: number;
  messages: ChatMessage[];
  messagesLoaded?: boolean;
}

export interface ApiHistoryItem {
  role: "user" | "assistant";
  content: string;
  attachments?: ChatAttachment[];
}

export interface ArtifactItem {
  id: string;
  title: string;
  lang: string;
  code: string;
  mode?: "preview" | "test" | "code";
}
