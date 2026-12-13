export type ProviderType =
  | "openai"
  | "anthropic"
  | "gemini"
  | "groq"
  | "openrouter"
  | "nvidia"
  | "mistral"
  | "ollama"
  | "demo";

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
  defaultLimit: number;
  tokenLimit: number;
  usedTokens: number;
  exhausted: boolean;
  exhaustReason: string;
  enabled: boolean;
}

export type ChatMessageKind = "user" | "assistant" | "system-switch" | "system-error";

export interface MessageMeta {
  modelName: string;
  provider: ProviderType;
  tierNumber: number;
  tokens: number;
  ms: number;
}

export interface ChatMessage {
  id: string;
  kind: ChatMessageKind;
  content: string;
  streaming?: boolean;
  meta?: MessageMeta;
}

export interface ChatThread {
  id: string;
  title: string;
  updatedAt: number;
  messages: ChatMessage[];
}

export interface ApiHistoryItem {
  role: "user" | "assistant";
  content: string;
}

export interface ArtifactItem {
  id: string;
  title: string;
  lang: string;
  code: string;
}

export interface LogEntry {
  id: string;
  time: string;
  text: string;
}
