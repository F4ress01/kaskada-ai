import type { ApiHistoryItem, ChatAttachment } from "../types";
import { formatSources, isWebSearchOn, providerSupportsWebSearch, type WebSource } from "../utils/webSearch";
import { formatProviderErrorMessage, ProviderApiError } from "./errors";
import { readSse } from "./sse";

/**
 * Bezpośrednie zapytania z przeglądarki do dostawców modeli (bez serwera pośredniczącego).
 * Klucz API trafia tylko do wybranego dostawcy.
 */

/** Status 0 = zapytanie w ogóle nie dotarło do dostawcy (sieć, CORS, wyłączona Ollama). */
export const NETWORK_ERROR_STATUS = 0;

export const OLLAMA_BASE = "http://localhost:11434";
export const ANTHROPIC_MAX_TOKENS = 16_000;
const MAX_ATTACHMENTS = 6;
const MAX_TEXT_ATTACHMENT = 200_000;
const MAX_IMAGE_BASE64 = 7_000_000;
const DATA_URL_IMAGE_RE = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/;

const OPENAI_COMPAT_ENDPOINTS: Record<string, string> = {
  openai: "https://api.openai.com/v1/chat/completions",
  groq: "https://api.groq.com/openai/v1/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
  nvidia: "https://integrate.api.nvidia.com/v1/chat/completions",
  mistral: "https://api.mistral.ai/v1/chat/completions",
  ollama: `${OLLAMA_BASE}/v1/chat/completions`,
};

export interface DirectStreamResult {
  tokens: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  truncated: boolean;
}

interface ImagePart {
  mimeType: string;
  base64: string;
  dataUrl: string;
}

interface PreparedMessage {
  role: "user" | "assistant";
  text: string;
  images: ImagePart[];
}

function imagesOf(attachments: ChatAttachment[] | undefined): ImagePart[] {
  const result: ImagePart[] = [];
  for (const att of (attachments ?? []).slice(0, MAX_ATTACHMENTS)) {
    if (att.kind !== "image" || !att.dataUrl) continue;
    const match = att.dataUrl.match(DATA_URL_IMAGE_RE);
    if (!match || match[2].length > MAX_IMAGE_BASE64) continue;
    result.push({ mimeType: match[1], base64: match[2], dataUrl: att.dataUrl });
  }
  return result;
}

/** Treść wiadomości razem z załącznikami tekstowymi (pliki trafiają do modelu jako bloki kodu). */
export function textWithFiles(item: ApiHistoryItem): string {
  const files = (item.attachments ?? [])
    .slice(0, MAX_ATTACHMENTS)
    .filter((a) => a.kind === "text" && typeof a.textContent === "string");
  const blocks = files.map(
    (a) => `[Załącznik: ${(a.name || "zalacznik").slice(0, 200)}]\n\`\`\`\n${(a.textContent as string).slice(0, MAX_TEXT_ATTACHMENT)}\n\`\`\``
  );
  const base = item.content.trim();
  if (blocks.length === 0) return item.content;
  return base ? `${base}\n\n${blocks.join("\n\n")}` : blocks.join("\n\n");
}

export const IMAGE_SKIPPED_NOTE = "[Użytkownik załączył obraz, ale ten model nie obsługuje obrazów — pominięto go.]";

export function sanitizeHistoryForModel(history: ApiHistoryItem[], acceptsImages = true): ApiHistoryItem[] {
  if (acceptsImages) return history;
  return history.map((m) => {
    const images = m.role === "user" ? imagesOf(m.attachments) : [];
    if (images.length === 0) return m;
    const textOnlyAttachments = (m.attachments ?? []).filter((a) => a.kind !== "image");
    const base = m.content.trim();
    return {
      ...m,
      content: base ? `${base}\n\n${IMAGE_SKIPPED_NOTE}` : IMAGE_SKIPPED_NOTE,
      attachments: textOnlyAttachments,
    };
  });
}

function prepare(history: ApiHistoryItem[], acceptsImages = true): PreparedMessage[] {
  return history
    .map((m) => {
      const images = m.role === "user" ? imagesOf(m.attachments) : [];
      const text = textWithFiles(m).trim();
      if (!acceptsImages && images.length > 0) {
        return { role: m.role, text: text ? `${text}\n\n${IMAGE_SKIPPED_NOTE}` : IMAGE_SKIPPED_NOTE, images: [] };
      }
      return { role: m.role, text, images };
    })
    .filter((m) => m.text.length > 0 || m.images.length > 0);
}

const IMAGE_ONLY_TEXT = "(Załączono obraz)";

export function buildOpenAiMessages(
  history: ApiHistoryItem[],
  systemPrompt: string,
  acceptsImages = true,
  mergeSystemIntoUser = false
) {
  const messages: Array<Record<string, unknown>> = [];
  const trimmedSys = systemPrompt.trim();
  let pendingSys = "";
  if (trimmedSys) {
    if (mergeSystemIntoUser) pendingSys = `[Instrukcja systemowa]\n${trimmedSys}\n\n`;
    else messages.push({ role: "system", content: trimmedSys });
  }
  for (const m of prepare(history, acceptsImages)) {
    let text = m.text;
    if (pendingSys && m.role === "user") {
      text = `${pendingSys}${text}`.trim();
      pendingSys = "";
    }
    if (m.images.length === 0) {
      messages.push({ role: m.role, content: text });
    } else {
      messages.push({
        role: m.role,
        content: [
          { type: "text", text: text || IMAGE_ONLY_TEXT },
          ...m.images.map((img) => ({ type: "image_url", image_url: { url: img.dataUrl } })),
        ],
      });
    }
  }
  if (pendingSys) {
    messages.unshift({ role: "user", content: pendingSys.trim() });
  }
  return messages;
}

type AnthropicBlock =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: string; data: string } };

/** Anthropic wymaga naprzemiennych ról i pierwszej wiadomości od użytkownika. */
export function buildAnthropicMessages(history: ApiHistoryItem[]) {
  const merged: Array<{ role: "user" | "assistant"; content: AnthropicBlock[] }> = [];
  for (const m of prepare(history)) {
    const blocks: AnthropicBlock[] = m.images.map((img) => ({
      type: "image",
      source: { type: "base64", media_type: img.mimeType, data: img.base64 },
    }));
    if (m.text) blocks.push({ type: "text", text: m.text });
    else blocks.push({ type: "text", text: IMAGE_ONLY_TEXT });
    const prev = merged[merged.length - 1];
    if (prev && prev.role === m.role) prev.content.push(...blocks);
    else merged.push({ role: m.role, content: blocks });
  }
  if (merged.length > 0 && merged[0].role !== "user") {
    merged.unshift({ role: "user", content: [{ type: "text", text: "(Kontekst rozmowy)" }] });
  }
  return merged;
}

function networkHint(provider: string): string {
  if (provider === "ollama") {
    return "Nie można połączyć się z lokalną Ollamą (localhost:11434). Uruchom ją z OLLAMA_ORIGINS=\"*\" (przeglądarka Safari blokuje takie połączenia).";
  }
  if (provider === "nvidia") {
    return "Nie można połączyć się z NVIDIA — to API zwykle blokuje zapytania z przeglądarki (CORS). Użyj serwera proxy (VITE_API_BASE_URL) albo innego dostawcy.";
  }
  return `Nie można połączyć się z dostawcą ${provider} (brak sieci albo blokada przeglądarki).`;
}

async function request(provider: string, url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    if (init.signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) throw err;
    throw new ProviderApiError(networkHint(provider), NETWORK_ERROR_STATUS);
  }
  if (!res.ok) throw await httpError(res);
  return res;
}

async function httpError(res: Response): Promise<ProviderApiError> {
  let rawBody = "";
  try {
    rawBody = await res.text();
  } catch {
    // brak treści odpowiedzi
  }
  const message = rawBody
    ? formatProviderErrorMessage(rawBody, res.status)
    : `Błąd dostawcy (HTTP ${res.status})`;
  return new ProviderApiError(message, res.status);
}

const interrupted = () =>
  new ProviderApiError("Połączenie z dostawcą zostało przerwane przed końcem odpowiedzi.", 502);

export interface DirectStreamParams {
  provider: string;
  modelId: string;
  history: ApiHistoryItem[];
  systemPrompt: string;
  apiKey: string;
  signal?: AbortSignal;
  /** false = model tekstowy, obrazy są pomijane z adnotacją dla modelu. */
  acceptsImages?: boolean;
  onDelta: (text: string) => void;
}

export async function streamDirect(p: DirectStreamParams): Promise<DirectStreamResult> {
  if (p.provider === "gemini") {
    throw new ProviderApiError("Wywołania Gemini obsługuje serwer (/api/chat/stream).", 400);
  }
  if (p.provider !== "ollama" && !p.apiKey.trim()) {
    throw new ProviderApiError(
      `Brak klucza API dla dostawcy ${p.provider.toUpperCase()}. Dodaj go w ustawieniach kluczy.`,
      401
    );
  }
  if (p.provider === "anthropic") return streamAnthropic(p);
  if (!OPENAI_COMPAT_ENDPOINTS[p.provider]) {
    throw new ProviderApiError(`Nieobsługiwany dostawca: ${p.provider}`, 400);
  }
  return streamOpenAiCompat(p);
}

async function streamOpenAiCompat(p: DirectStreamParams): Promise<DirectStreamResult> {
  const isGemma = /\bgemma\b/i.test(p.modelId);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (p.provider !== "ollama") headers.Authorization = `Bearer ${p.apiKey.trim()}`;
  if (p.provider === "openrouter") {
    headers["HTTP-Referer"] = typeof window !== "undefined" ? window.location.origin : "";
    headers["X-Title"] = "Kaskada AI";
  }
  const body: Record<string, unknown> = {
    model: p.modelId,
    messages: buildOpenAiMessages(p.history, p.systemPrompt, p.acceptsImages !== false, isGemma),
    stream: true,
  };
  if (["openai", "groq"].includes(p.provider) || (p.provider === "openrouter" && !isGemma)) {
    body.stream_options = { include_usage: true };
  }
  const webSources: WebSource[] = [];
  if (p.provider === "openrouter" && isWebSearchOn()) {
    body.plugins = [{ id: "web", max_results: 4 }];
  }

  const res = await request(p.provider, OPENAI_COMPAT_ENDPOINTS[p.provider], {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: p.signal,
  });

  const out: DirectStreamResult = { tokens: null, inputTokens: null, outputTokens: null, truncated: false };
  let finished = false;
  await readSse(
    res,
    (event) => {
      const errObj = event.error as
        | { message?: string; code?: number; metadata?: { raw?: string; provider_name?: string } }
        | undefined;
      if (errObj) {
        const status = typeof errObj.code === "number" ? errObj.code : 502;
        throw new ProviderApiError(
          formatProviderErrorMessage(JSON.stringify({ error: errObj }), status),
          status
        );
      }
      const choices = event.choices as
        | Array<{ delta?: { content?: string }; finish_reason?: string | null }>
        | undefined;
      if (choices?.[0]?.finish_reason) finished = true;
      if (choices?.[0]?.finish_reason === "length") out.truncated = true;
      const delta = choices?.[0]?.delta?.content;
      if (delta) p.onDelta(delta);
      const annotations = (choices?.[0]?.delta as { annotations?: Array<{ type?: string; url_citation?: { url?: string; title?: string } }> } | undefined)?.annotations;
      if (annotations) {
        for (const a of annotations) {
          if (a.type === "url_citation" && a.url_citation?.url) webSources.push({ title: a.url_citation.title ?? a.url_citation.url, url: a.url_citation.url });
        }
      }
      const usage =
        (event.usage as { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined) ||
        (event.x_groq as { usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } } | undefined)
          ?.usage;
      if (usage) {
        if (typeof usage.prompt_tokens === "number") out.inputTokens = usage.prompt_tokens;
        if (typeof usage.completion_tokens === "number") out.outputTokens = usage.completion_tokens;
        if (typeof usage.total_tokens === "number") out.tokens = usage.total_tokens;
      }
    },
    p.signal
  );
  if (!finished) throw interrupted();
  const webText = formatSources(webSources);
  if (webText) p.onDelta(webText);
  return out;
}

async function streamAnthropic(p: DirectStreamParams): Promise<DirectStreamResult> {
  const payload: Record<string, unknown> = {
    model: p.modelId,
    max_tokens: ANTHROPIC_MAX_TOKENS,
    messages: buildAnthropicMessages(p.history),
    stream: true,
  };
  if (p.systemPrompt.trim()) payload.system = p.systemPrompt.trim();
  const sources: WebSource[] = [];
  if (isWebSearchOn() && providerSupportsWebSearch("anthropic")) {
    payload.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }];
  }

  const res = await request("anthropic", "https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": p.apiKey.trim(),
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify(payload),
    signal: p.signal,
  });

  const out: DirectStreamResult = { tokens: null, inputTokens: null, outputTokens: null, truncated: false };
  let finished = false;
  await readSse(
    res,
    (event, eventName) => {
      if (eventName === "error" || event.type === "error") {
        const errObj = event.error as { message?: string; type?: string } | undefined;
        throw new ProviderApiError(
          errObj?.message || "Błąd strumienia Anthropic",
          errObj?.type === "overloaded_error" ? 529 : errObj?.type === "rate_limit_error" ? 429 : 502
        );
      }
      if (event.type === "message_start") {
        const msg = event.message as { usage?: { input_tokens?: number } } | undefined;
        if (typeof msg?.usage?.input_tokens === "number") out.inputTokens = msg.usage.input_tokens;
      }
      if (event.type === "content_block_start") {
        const block = event.content_block as { type?: string; content?: unknown } | undefined;
        if (block?.type === "web_search_tool_result" && Array.isArray(block.content)) {
          for (const r of block.content as Array<{ title?: string; url?: string }>) {
            if (r?.url) sources.push({ title: r.title ?? r.url, url: r.url });
          }
        }
      }
      if (event.type === "content_block_delta") {
        const delta = event.delta as { type?: string; text?: string } | undefined;
        if (delta?.type === "text_delta" && delta.text) p.onDelta(delta.text);
      }
      if (event.type === "message_delta") {
        const stop = (event.delta as { stop_reason?: string } | undefined)?.stop_reason;
        if (stop === "max_tokens") out.truncated = true;
        const usage = event.usage as { output_tokens?: number } | undefined;
        if (typeof usage?.output_tokens === "number") out.outputTokens = usage.output_tokens;
      }
      if (event.type === "message_stop") finished = true;
    },
    p.signal
  );
  if (!finished) throw interrupted();
  const sourcesText = formatSources(sources);
  if (sourcesText) p.onDelta(sourcesText);
  out.tokens =
    out.inputTokens !== null && out.outputTokens !== null
      ? out.inputTokens + out.outputTokens
      : out.outputTokens ?? out.inputTokens;
  return out;
}

export async function listOllamaModels(): Promise<string[]> {
  const res = await request("ollama", `${OLLAMA_BASE}/api/tags`, { signal: AbortSignal.timeout(2500) });
  const json = (await res.json()) as { models?: Array<{ name: string }> };
  return (json.models ?? []).map((m) => m.name);
}
