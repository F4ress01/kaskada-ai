import type { ApiHistoryItem, ApiKeys, ModelConfig } from "../types";

export class ProviderApiError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "ProviderApiError";
    this.status = status;
  }
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

export function isQuotaOrUnavailableError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const status = err instanceof ProviderApiError ? err.status : undefined;
  const msg = err.message.toLowerCase();
  return (
    status === 429 ||
    status === 402 ||
    status === 404 ||
    status === 410 ||
    status === 502 ||
    status === 503 ||
    msg.includes("rate") ||
    msg.includes("quota") ||
    msg.includes("limit") ||
    msg.includes("exceeded") ||
    msg.includes("exhausted") ||
    msg.includes("overloaded") ||
    msg.includes("resource_exhausted") ||
    msg.includes("not found")
  );
}

function estimateTokens(history: { content: string }[], reply: string): number {
  const chars = history.reduce((sum, item) => sum + item.content.length, 0) + reply.length;
  return Math.max(1, Math.ceil(chars / 4));
}

async function readNormalizedSseStream(
  response: Response,
  onEvent: (data: { type?: string; text?: string; tokens?: number; message?: string; status?: number }) => void,
  signal?: AbortSignal
): Promise<void> {
  if (!response.body) throw new ProviderApiError("Brak strumienia odpowiedzi");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      if (signal?.aborted) throw new DOMException("Przerwano", "AbortError");
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          onEvent(
            JSON.parse(payload) as {
              type?: string;
              text?: string;
              tokens?: number;
              message?: string;
              status?: number;
            }
          );
        } catch {
          // ignore malformed keepalive events
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export interface StreamParams {
  model: ModelConfig;
  history: ApiHistoryItem[];
  systemPrompt: string;
  keys: ApiKeys;
  signal?: AbortSignal;
  onChunk: (partialReply: string) => void;
}

export interface StreamResult {
  reply: string;
  tokens: number;
  ms: number;
}

export async function streamFromModel({
  model,
  history,
  systemPrompt,
  keys,
  signal,
  onChunk,
}: StreamParams): Promise<StreamResult> {
  const start = performance.now();

  if (model.provider === "demo") {
    const lastUser = history[history.length - 1]?.content ?? "";
    const demoProfiles: Record<string, string> = {
      "demo-gpt":
        "Symulacja odpowiedzi w stylu OpenAI GPT-4o. W trybie rzeczywistym korzysta z Twojego klucza API OpenAI.",
      "demo-claude":
        "Symulacja odpowiedzi w stylu Anthropic Claude Sonnet 4. W trybie rzeczywistym korzysta z Twojego klucza API Anthropic.",
      "demo-gemini":
        "Symulacja odpowiedzi w stylu Google Gemini 4 Hydrogen. W trybie rzeczywistym korzysta z Twojego klucza Google Gemini.",
      "demo-lite":
        "Zwięzła odpowiedź awaryjnego modelu 20B w trybie demonstracyjnym.",
    };
    const wantsDemoWidget = /html|strona|widget|zegar|karta|artifact|przycisk/i.test(lastUser);
    const fullReply = wantsDemoWidget
      ? `**[${model.name}]** — przygotowałem interaktywny podgląd HTML w panelu **Artifacts**:\n\n\`\`\`html\n<div style="font-family:'Plus Jakarta Sans',sans-serif;padding:28px;background:#1f1e1c;color:#eceae4;border-radius:14px;text-align:center;border:1px solid rgba(255,255,255,0.12);">\n  <h2 style="color:#d97757;margin:0 0 8px;">Podgląd na żywo (${model.name})</h2>\n  <p style="margin:0 0 18px;color:#a19e95;">Wygenerowano w panelu Artifacts.</p>\n  <button onclick="this.textContent='Kliknięto! ✓'" style="padding:10px 18px;border:none;border-radius:8px;background:#d97757;color:#fff;font-weight:600;cursor:pointer;">Kliknij mnie</button>\n</div>\n\`\`\``
      : `**[${model.name}]**\n\n${
          demoProfiles[model.id] ?? "Odpowiedź modelu demonstracyjnego."
        }\n\nTwoje pytanie: *„${lastUser.slice(0, 75)}${
          lastUser.length > 75 ? "..." : ""
        }”*\nMożesz przełączać się ręcznie między **GPT**, **Claude** i **Gemini** na pasku wyboru modelu lub włączyć **Auto-kaskadę**.`;

    const parts = fullReply.split(/(\s+)/);
    let current = "";
    for (const part of parts) {
      if (signal?.aborted) throw new DOMException("Przerwano", "AbortError");
      current += part;
      onChunk(current);
      await new Promise((resolve) => setTimeout(resolve, 14));
    }
    const tokens = Math.max(85, Math.min(180, Math.ceil((lastUser.length + fullReply.length) / 3)));
    return { reply: fullReply, tokens, ms: Math.round(performance.now() - start) };
  }

  const providerKey = model.provider === "ollama" ? "" : keys[model.provider];
  const res = await fetch("/api/chat/stream", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(providerKey ? { "x-provider-key": providerKey } : {}),
    },
    body: JSON.stringify({
      provider: model.provider,
      modelId: model.id,
      history,
      systemPrompt,
    }),
    signal,
  });

  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ProviderApiError(errJson.error || `HTTP ${res.status}`, res.status);
  }

  let reply = "";
  let totalTokens = 0;

  await readNormalizedSseStream(
    res,
    (event) => {
      if (event.type === "error") {
        throw new ProviderApiError(
          event.message || "Błąd strumienia odpowiedzi",
          event.status ?? 500
        );
      }
      if (event.type === "delta" && event.text) {
        reply += event.text;
        onChunk(reply);
      }
      if (event.type === "done" && typeof event.tokens === "number" && event.tokens > 0) {
        totalTokens = event.tokens;
      }
    },
    signal
  );

  if (!reply) reply = "(Brak treści odpowiedzi)";
  return {
    reply,
    tokens: totalTokens || estimateTokens(history, reply),
    ms: Math.round(performance.now() - start),
  };
}

export interface OpenRouterModelInfo {
  id: string;
  name?: string;
  context_length?: number;
  pricing?: { prompt?: string; completion?: string };
}

export async function fetchOpenRouterFreeModels(): Promise<OpenRouterModelInfo[]> {
  const res = await fetch("/api/providers/openrouter-free");
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ProviderApiError(err.error || `HTTP ${res.status}`, res.status);
  }
  const json = (await res.json()) as { models?: OpenRouterModelInfo[] };
  return json.models ?? [];
}

export async function fetchOllamaLocalModels(): Promise<string[]> {
  const res = await fetch("/api/providers/ollama-tags");
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ProviderApiError(
      err.error || "Nie wykryto serwera Ollama (port 11434)",
      res.status
    );
  }
  const json = (await res.json()) as { models?: string[] };
  return json.models ?? [];
}
