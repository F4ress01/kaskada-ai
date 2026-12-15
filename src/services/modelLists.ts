/** Adresy list modeli dostawców — wspólne dla przeglądarki i opcjonalnego serwera proxy. */
type IdList = { data?: Array<{ id: string }> };
const ids = (json: unknown) => ((json as IdList).data ?? []).map((m) => m.id);
const bearer = (key: string): Record<string, string> => ({ Authorization: `Bearer ${key}` });

export interface ModelListSource {
  url: string;
  headers: (key: string) => Record<string, string>;
  pick: (json: unknown) => string[];
}

export const MODEL_LISTS: Record<string, ModelListSource> = {
  openai: {
    url: "https://api.openai.com/v1/models",
    headers: bearer,
    pick: (json) =>
      ids(json).filter(
        (id) => /^(gpt|o\d)/.test(id) && !/(audio|realtime|tts|transcribe|image|embedding)/.test(id)
      ),
  },
  anthropic: {
    url: "https://api.anthropic.com/v1/models?limit=100",
    headers: (key) => ({
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    }),
    pick: ids,
  },
  gemini: {
    url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
    headers: (key) => ({ "x-goog-api-key": key }),
    pick: (json) =>
      ((json as { models?: Array<{ name: string; supportedGenerationMethods?: string[] }> }).models ?? [])
        .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
        .map((m) => m.name.replace(/^models\//, "")),
  },
  groq: { url: "https://api.groq.com/openai/v1/models", headers: bearer, pick: ids },
  openrouter: { url: "https://openrouter.ai/api/v1/models", headers: bearer, pick: ids },
  mistral: { url: "https://api.mistral.ai/v1/models", headers: bearer, pick: ids },
  nvidia: { url: "https://integrate.api.nvidia.com/v1/models", headers: bearer, pick: ids },
};
