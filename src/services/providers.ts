import type { ApiHistoryItem, ApiKeys, ModelConfig } from "../types";
import { GoogleGenAI } from "@google/genai";
import { buildApiUrl, getConfiguredApiBaseUrl, isStaticPagesHostWithoutApi } from "./apiBase";
import { classifyProviderError, ProviderApiError } from "./errors";
import { readSse } from "./sse";

export { ProviderApiError };

const MISSING_PAGES_API_MESSAGE =
  "Aplikacja działa bez skonfigurowanego serwera backendu API (lub HTTP 405). Podaj klucz BYOK i użyj trybu bezpośredniego lub uruchom serwer proxy (server.ts).";

async function streamDirectFromClient({
  model,
  history,
  systemPrompt,
  apiKey,
  signal,
  onChunk,
}: {
  model: ModelConfig;
  history: ApiHistoryItem[];
  systemPrompt: string;
  apiKey: string;
  signal?: AbortSignal;
  onChunk: (partialReply: string) => void;
}): Promise<StreamResult> {
  const provider = model.provider;
  if (provider === "anthropic") {
    throw new ProviderApiError(
      "Model Anthropic wymaga uruchomionego serwera proxy (tsx server.ts), ponieważ Anthropic blokuje zapytania z przeglądarki (CORS)."
    );
  }

  if (provider === "gemini") {
    const ai = new GoogleGenAI({ apiKey });
    const contents = history.map((msg) => {
      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      for (const att of (msg.attachments || [])) {
        if (att.kind === "image" && att.dataUrl) {
          const match = att.dataUrl.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
          if (match) {
            parts.push({ inlineData: { mimeType: match[1], data: match[2] } });
          }
        }
      }
      parts.push({ text: msg.content || "(Załączono obraz)" });
      return {
        role: msg.role === "assistant" ? "model" : "user",
        parts,
      };
    });

    const config: { systemInstruction?: string; abortSignal?: AbortSignal } = {};
    if (systemPrompt) config.systemInstruction = systemPrompt;
    if (signal) config.abortSignal = signal;

    const stream = await ai.models.generateContentStream({
      model: model.id,
      contents,
      config,
    });

    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    let totalTokens: number | null = null;
    let truncated = false;
    const typer = createSmoothTextStreamer(onChunk, signal);

    try {
      for await (const chunk of stream) {
        if (signal?.aborted) break;
        const text = chunk.text ?? "";
        if (text) typer.push(text);
        if (String(chunk.candidates?.[0]?.finishReason) === "MAX_TOKENS") truncated = true;
        if (chunk.usageMetadata) {
          if (typeof chunk.usageMetadata.promptTokenCount === "number") inputTokens = chunk.usageMetadata.promptTokenCount;
          if (typeof chunk.usageMetadata.candidatesTokenCount === "number") outputTokens = chunk.usageMetadata.candidatesTokenCount;
          if (typeof chunk.usageMetadata.totalTokenCount === "number") totalTokens = chunk.usageMetadata.totalTokenCount;
        }
      }
    } catch (err) {
      typer.abortCleanup();
      throw err;
    }

    const reply = await typer.finish();
    return { reply: reply || "(Brak treści)", tokens: totalTokens, inputTokens, outputTokens, ms: 0 };
  }

  const OPENAI_ENDPOINTS: Record<string, string> = {
    openai: "https://api.openai.com/v1/chat/completions",
    groq: "https://api.groq.com/openai/v1/chat/completions",
    openrouter: "https://openrouter.ai/api/v1/chat/completions",
    nvidia: "https://integrate.api.nvidia.com/v1/chat/completions",
    mistral: "https://api.mistral.ai/v1/chat/completions",
  };

  const endpoint = OPENAI_ENDPOINTS[provider];
  if (!endpoint) {
    throw new ProviderApiError(`Nieobsługiwany dostawca: ${provider}`);
  }

  const messages = [
    ...(systemPrompt.trim() ? [{ role: "system", content: systemPrompt.trim() }] : []),
    ...history.map((m) => ({ role: m.role, content: m.content })),
  ];

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
  };
  if (provider === "openrouter" && typeof window !== "undefined") {
    headers["HTTP-Referer"] = window.location.origin;
    headers["X-Title"] = "Kaskada AI";
  }

  const res = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: model.id,
      messages,
      stream: true,
      ...(provider === "openai" || provider === "groq" || provider === "openrouter"
        ? { stream_options: { include_usage: true } }
        : {}),
    }),
    signal,
  });

  if (!res.ok) {
    const errJson = await safeParseJson<{ error?: { message?: string }; message?: string }>(res);
    throw new ProviderApiError(
      errJson?.error?.message || errJson?.message || `Bezpośrednie zapytanie HTTP ${res.status}`,
      res.status
    );
  }

  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let totalTokens: number | null = null;
  let truncated = false;
  const typer = createSmoothTextStreamer(onChunk, signal);

  try {
    await readSse(
      res,
      (event) => {
        const errObj = event.error as { message?: string } | undefined;
        if (errObj) throw new ProviderApiError(errObj.message || "Błąd dostawcy", 500);
        const choices = event.choices as
          | Array<{ delta?: { content?: string }; finish_reason?: string | null }>
          | undefined;
        if (choices?.[0]?.finish_reason === "length") truncated = true;
        const delta = choices?.[0]?.delta?.content ?? "";
        if (delta) typer.push(delta);
        const usage =
          (event.usage as { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined) ||
          (event.x_groq as { usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } } | undefined)?.usage;
        if (usage) {
          if (typeof usage.prompt_tokens === "number") inputTokens = usage.prompt_tokens;
          if (typeof usage.completion_tokens === "number") outputTokens = usage.completion_tokens;
          if (typeof usage.total_tokens === "number") totalTokens = usage.total_tokens;
        }
      },
      signal
    );
  } catch (err) {
    typer.abortCleanup();
    throw err;
  }

  const reply = await typer.finish();
  return { reply: reply || "(Brak treści)", tokens: totalTokens, inputTokens, outputTokens, ms: 0 };
}

function isMissingPagesBackendResponse(res: Response, expectedContentType: string): boolean {
  if (typeof window === "undefined") return false;
  if (!isStaticPagesHostWithoutApi(window.location.hostname, getConfiguredApiBaseUrl())) {
    return false;
  }
  const contentType = res.headers.get("content-type") || "";
  return res.status === 404 || res.status === 405 || !contentType.includes(expectedContentType);
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

export function isQuotaOrUnavailableError(err: unknown): boolean {
  return classifyProviderError(err) !== null;
}

export const TRUNCATED_NOTE =
  "\n\n> ⚠️ Odpowiedź została ucięta z powodu limitu długości modelu. Napisz „kontynuuj”, aby dostać resztę.";

async function safeParseJson<T>(res: Response): Promise<T | null> {
  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    return null;
  }
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function createSmoothTextStreamer(
  onChunk: (partialReply: string) => void,
  signal?: AbortSignal
) {
  let fullText = "";
  let displayedLen = 0;
  let streamEnded = false;
  let timerId: number | null = null;
  let drainResolve: (() => void) | null = null;
  let drainReject: ((err: unknown) => void) | null = null;

  const stopTimer = () => {
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
  };

  const cleanup = () => {
    stopTimer();
    if (signal) {
      signal.removeEventListener("abort", onAbort);
    }
  };

  const onAbort = () => {
    cleanup();
    if (drainReject) {
      const rej = drainReject;
      drainResolve = null;
      drainReject = null;
      rej(new DOMException("Przerwano", "AbortError"));
    }
  };

  if (signal) {
    signal.addEventListener("abort", onAbort, { once: true });
  }

  const tick = () => {
    if (signal?.aborted) {
      onAbort();
      return;
    }
    const remaining = fullText.length - displayedLen;
    if (remaining <= 0) {
      if (streamEnded) {
        cleanup();
        if (drainResolve) {
          const res = drainResolve;
          drainResolve = null;
          drainReject = null;
          res();
        }
      }
      return;
    }

    let step: number;
    if (remaining <= 24) {
      step = 2;
    } else if (remaining <= 90) {
      step = 4;
    } else if (remaining <= 320) {
      step = Math.ceil(remaining / 24);
    } else {
      step = Math.ceil(remaining / 18);
    }

    let nextLen = Math.min(fullText.length, displayedLen + step);
    if (nextLen < fullText.length) {
      const code = fullText.charCodeAt(nextLen - 1);
      if (code >= 0xd800 && code <= 0xdbff) {
        nextLen = Math.min(fullText.length, nextLen + 1);
      }
    }

    displayedLen = nextLen;
    onChunk(fullText.slice(0, displayedLen));

    if (displayedLen >= fullText.length && streamEnded) {
      cleanup();
      if (drainResolve) {
        const res = drainResolve;
        drainResolve = null;
        drainReject = null;
        res();
      }
    }
  };

  const ensureTimer = () => {
    if (timerId === null) {
      timerId = window.setInterval(tick, 24);
    }
  };

  return {
    push(delta: string) {
      if (!delta) return;
      fullText += delta;
      ensureTimer();
      if (displayedLen === 0) {
        tick();
      }
    },
    async finish(): Promise<string> {
      streamEnded = true;
      if (signal?.aborted) {
        cleanup();
        throw new DOMException("Przerwano", "AbortError");
      }
      if (displayedLen >= fullText.length) {
        cleanup();
        return fullText;
      }
      ensureTimer();
      await new Promise<void>((resolve, reject) => {
        drainResolve = resolve;
        drainReject = reject;
      });
      return fullText;
    },
    abortCleanup() {
      cleanup();
    },
  };
}

async function streamDirectFromOllama({
  model,
  history,
  systemPrompt,
  signal,
  onChunk,
}: {
  model: ModelConfig;
  history: ApiHistoryItem[];
  systemPrompt: string;
  signal?: AbortSignal;
  onChunk: (partialReply: string) => void;
}): Promise<StreamResult> {
  const start = performance.now();
  const messages = [
    ...(systemPrompt.trim() ? [{ role: "system", content: systemPrompt.trim() }] : []),
    ...history.map((m) => ({ role: m.role, content: m.content })),
  ];

  const res = await fetch("http://localhost:11434/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: model.id,
      messages,
      stream: true,
    }),
    signal,
  });

  if (!res.ok) {
    const errJson = await safeParseJson<{ error?: { message?: string }; message?: string }>(res);
    throw new ProviderApiError(
      errJson?.error?.message || errJson?.message || `Ollama HTTP ${res.status}`,
      res.status
    );
  }

  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let totalTokens: number | null = null;
  let truncated = false;
  const typer = createSmoothTextStreamer(onChunk, signal);

  try {
    await readSse(
      res,
      (event) => {
        const errObj = event.error as { message?: string } | undefined;
        if (errObj) throw new ProviderApiError(errObj.message || "Błąd Ollamy", 500);
        const choices = event.choices as
          | Array<{ delta?: { content?: string }; finish_reason?: string }>
          | undefined;
        if (choices?.[0]?.finish_reason === "length") truncated = true;
        const delta = choices?.[0]?.delta?.content ?? "";
        if (delta) typer.push(delta);
        const usage = event.usage as
          | { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
          | undefined;
        if (typeof usage?.prompt_tokens === "number") inputTokens = usage.prompt_tokens;
        if (typeof usage?.completion_tokens === "number") outputTokens = usage.completion_tokens;
        if (typeof usage?.total_tokens === "number") totalTokens = usage.total_tokens;
      },
      signal
    );
  } catch (err) {
    typer.abortCleanup();
    throw err;
  }

  const generationMs = Math.round(performance.now() - start);
  let reply = await typer.finish();
  if (!reply) reply = "(Brak treści odpowiedzi)";
  if (truncated) reply += TRUNCATED_NOTE;
  return { reply, tokens: totalTokens, inputTokens, outputTokens, ms: generationMs };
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
  tokens: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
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
  const isRemoteHost =
    typeof window !== "undefined" &&
    window.location.hostname !== "localhost" &&
    window.location.hostname !== "127.0.0.1";

  if (model.provider === "ollama" && isRemoteHost) {
    try {
      return await streamDirectFromOllama({
        model,
        history,
        systemPrompt,
        signal,
        onChunk,
      });
    } catch (err) {
      if (isAbortError(err)) throw err;
      throw new ProviderApiError(
        "Brak połączenia z lokalną Ollamą (localhost:11434). Upewnij się, że Ollama działa z OLLAMA_ORIGINS=*."
      );
    }
  }

  const providerKey = model.provider === "ollama" ? "" : keys[model.provider];

  let res: Response;
  try {
    res = await fetch(buildApiUrl("/api/chat/stream"), {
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
  } catch {
    if (model.provider === "ollama" || providerKey) {
      return await streamDirectFromClient({
        model,
        history,
        systemPrompt,
        apiKey: providerKey,
        signal,
        onChunk,
      });
    }
    throw new ProviderApiError("Błąd połączenia z serwerem proxy API.");
  }

  const contentType = res.headers.get("content-type") || "";
  if (!res.ok || !contentType.includes("text/event-stream")) {
    if (model.provider === "ollama" || providerKey) {
      try {
        return await streamDirectFromClient({
          model,
          history,
          systemPrompt,
          apiKey: providerKey,
          signal,
          onChunk,
        });
      } catch (directErr) {
        if (directErr instanceof ProviderApiError) throw directErr;
      }
    }
    if (isMissingPagesBackendResponse(res, "text/event-stream")) {
      throw new ProviderApiError(MISSING_PAGES_API_MESSAGE, res.status);
    }
    const errJson = await safeParseJson<{ error?: string }>(res);
    throw new ProviderApiError(
      errJson?.error || `Błąd serwera (HTTP ${res.status})`,
      res.status
    );
  }

  let totalTokens: number | null = null;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let truncated = false;
  let completed = false;
  const typer = createSmoothTextStreamer(onChunk, signal);

  try {
    await readSse(
      res,
      (event) => {
        if (event.type === "error") {
          throw new ProviderApiError(
            typeof event.message === "string" ? event.message : "Błąd strumienia odpowiedzi",
            typeof event.status === "number" ? event.status : 500
          );
        }
        if (event.type === "delta" && typeof event.text === "string") {
          typer.push(event.text);
        }
        if (event.type === "done") {
          completed = true;
          truncated = event.truncated === true;
          if (typeof event.tokens === "number") totalTokens = event.tokens;
          if (typeof event.inputTokens === "number") inputTokens = event.inputTokens;
          if (typeof event.outputTokens === "number") outputTokens = event.outputTokens;
        }
      },
      signal
    );
    if (!completed) {
      throw new ProviderApiError("Połączenie z dostawcą zostało przerwane przed końcem odpowiedzi.", 502);
    }
  } catch (err) {
    typer.abortCleanup();
    throw err;
  }

  const generationMs = Math.round(performance.now() - start);
  let reply = await typer.finish();
  if (!reply) reply = "(Brak treści odpowiedzi)";
  if (truncated) reply += TRUNCATED_NOTE;
  return {
    reply,
    tokens: totalTokens,
    inputTokens,
    outputTokens,
    ms: generationMs,
  };
}

export async function fetchOllamaLocalModels(): Promise<string[]> {
  // 1. Try user's local browser -> localhost:11434 directly (works on Cloud Run when OLLAMA_ORIGINS=* is set)
  for (const url of ["http://localhost:11434/api/tags", "http://127.0.0.1:11434/api/tags"]) {
    try {
      const directRes = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (directRes.ok) {
        const directJson = await safeParseJson<{ models?: Array<{ name: string }> }>(directRes);
        if (directJson && Array.isArray(directJson.models)) {
          return directJson.models.map((m) => m.name);
        }
      }
    } catch {
      // Fallback to server proxy below
    }
  }

  // 2. Fallback to same-origin backend proxy (works when app is hosted locally alongside Ollama)
  const isRemoteHost =
    typeof window !== "undefined" &&
    window.location.hostname !== "localhost" &&
    window.location.hostname !== "127.0.0.1";

  try {
    const res = await fetch(buildApiUrl("/api/providers/ollama-tags"));
    if (isMissingPagesBackendResponse(res, "application/json")) {
      throw new ProviderApiError(MISSING_PAGES_API_MESSAGE, res.status);
    }
    const json = await safeParseJson<{ models?: string[]; error?: string }>(res);
    if (res.ok && json && Array.isArray(json.models)) {
      return json.models;
    }
    if (json?.error) {
      throw new ProviderApiError(json.error, res.status);
    }
  } catch (err) {
    if (err instanceof ProviderApiError) {
      if (err.message === MISSING_PAGES_API_MESSAGE) {
        throw err;
      }
      if (isRemoteHost) {
        throw new ProviderApiError(
          "Nie wykryto lokalnej Ollamy na porcie 11434. W wersji chmurowej uruchom Ollamę z OLLAMA_ORIGINS=\"*\" lub uruchom aplikację lokalnie.",
          err.status
        );
      }
    }
  }

  throw new ProviderApiError("Brak połączenia z lokalną Ollamą (localhost:11434).");
}

export async function fetchAvailableModels(
  provider: string,
  apiKey: string
): Promise<string[]> {
  const res = await fetch(buildApiUrl("/api/models/fetch"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider, apiKey }),
  });
  if (isMissingPagesBackendResponse(res, "application/json")) {
    throw new ProviderApiError(MISSING_PAGES_API_MESSAGE, res.status);
  }
  const json = await safeParseJson<{ models?: string[]; error?: string }>(res);
  if (!res.ok) {
    throw new ProviderApiError(json?.error || `Błąd pobierania modeli (HTTP ${res.status})`, res.status);
  }
  if (json && Array.isArray(json.models)) {
    return json.models;
  }
  return [];
}
