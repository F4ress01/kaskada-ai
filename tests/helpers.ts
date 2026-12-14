import type { ApiKeys, ModelConfig } from "../src/types";

export const emptyKeys: ApiKeys = {
  openai: "", anthropic: "", gemini: "", groq: "", openrouter: "", nvidia: "", mistral: "", ollamaEnabled: false,
};

export function model(id: string, extra: Partial<ModelConfig> = {}): ModelConfig {
  return {
    id, name: id, provider: "openai", family: "GPT", note: "", usedTokens: 0, unknownTokenResponses: 0,
    exhausted: false, exhaustReason: "", enabled: true, ...extra,
  };
}
