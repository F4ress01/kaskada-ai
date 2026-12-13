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

async function readNormalizedSseStream(
  response: Response,
  onEvent: (data: {
    type?: string;
    text?: string;
    tokens?: number | null;
    inputTokens?: number | null;
    outputTokens?: number | null;
    message?: string;
    status?: number;
  }) => void,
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
              tokens?: number | null;
              inputTokens?: number | null;
              outputTokens?: number | null;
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

  if (!res.body) throw new ProviderApiError("Brak strumienia odpowiedzi z Ollamy");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let totalTokens: number | null = null;
  const typer = createSmoothTextStreamer(onChunk, signal);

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
          const event = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string } }>;
            usage?: {
              prompt_tokens?: number;
              completion_tokens?: number;
              total_tokens?: number;
            };
          };
          const delta = event.choices?.[0]?.delta?.content ?? "";
          if (delta) {
            typer.push(delta);
          }
          if (event.usage) {
            if (typeof event.usage.prompt_tokens === "number") {
              inputTokens = event.usage.prompt_tokens;
            }
            if (typeof event.usage.completion_tokens === "number") {
              outputTokens = event.usage.completion_tokens;
            }
            if (typeof event.usage.total_tokens === "number") {
              totalTokens = event.usage.total_tokens;
            }
          }
        } catch {
          // ignore keepalives
        }
      }
    }
  } catch (err) {
    typer.abortCleanup();
    throw err;
  } finally {
    reader.releaseLock();
  }

  const generationMs = Math.round(performance.now() - start);
  let reply = await typer.finish();
  if (!reply) reply = "(Brak treści odpowiedzi)";
  return {
    reply,
    tokens: totalTokens,
    inputTokens,
    outputTokens,
    ms: generationMs,
  };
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
    const errJson = await safeParseJson<{ error?: string }>(res);
    throw new ProviderApiError(
      errJson?.error || `Błąd serwera (HTTP ${res.status})`,
      res.status
    );
  }

  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("text/event-stream")) {
    throw new ProviderApiError(
      "Serwer proxy czatu nie odpowiedział strumieniem SSE. Odśwież stronę lub sprawdź połączenie."
    );
  }

  let totalTokens: number | null = null;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  const typer = createSmoothTextStreamer(onChunk, signal);

  try {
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
          typer.push(event.text);
        }
        if (event.type === "done") {
          if (typeof event.tokens === "number") totalTokens = event.tokens;
          if (typeof event.inputTokens === "number") inputTokens = event.inputTokens;
          if (typeof event.outputTokens === "number") outputTokens = event.outputTokens;
        }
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
    const res = await fetch("/api/providers/ollama-tags");
    const json = await safeParseJson<{ models?: string[]; error?: string }>(res);
    if (res.ok && json && Array.isArray(json.models)) {
      return json.models;
    }
    if (json?.error) {
      throw new ProviderApiError(json.error, res.status);
    }
  } catch (err) {
    if (err instanceof ProviderApiError) {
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
  const res = await fetch("/api/models/fetch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider, apiKey }),
  });
  const json = await safeParseJson<{ models?: string[]; error?: string }>(res);
  if (!res.ok) {
    throw new ProviderApiError(json?.error || `Błąd pobierania modeli (HTTP ${res.status})`, res.status);
  }
  if (json && Array.isArray(json.models)) {
    return json.models;
  }
  return [];
}
