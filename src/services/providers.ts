import type { ApiHistoryItem, ApiKeys, ModelConfig } from "../types";
import { getConfiguredApiBaseUrl, buildApiUrl } from "./apiBase";
import { listOllamaModels, NETWORK_ERROR_STATUS, streamDirect, type DirectStreamResult } from "./directProviders";
import { classifyProviderError, ProviderApiError } from "./errors";
import { MODEL_LISTS } from "./modelLists";
import { readSse } from "./sse";

export { ProviderApiError };

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

export function isQuotaOrUnavailableError(err: unknown): boolean {
  return classifyProviderError(err) !== null;
}

export const TRUNCATED_NOTE =
  "\n\n> ⚠️ Odpowiedź została ucięta z powodu limitu długości modelu. Napisz „kontynuuj”, aby dostać resztę.";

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

/** Opcjonalny serwer proxy (VITE_API_BASE_URL) — tylko gdy przeglądarka nie może połączyć się z dostawcą (CORS). */
async function streamViaProxy(
  p: StreamParams,
  apiKey: string,
  onDelta: (text: string) => void
): Promise<DirectStreamResult> {
  const res = await fetch(buildApiUrl("/api/chat/stream"), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(apiKey ? { "x-provider-key": apiKey } : {}) },
    body: JSON.stringify({
      provider: p.model.provider,
      modelId: p.model.id,
      history: p.history,
      systemPrompt: p.systemPrompt,
    }),
    signal: p.signal,
  });
  if (!res.ok || !(res.headers.get("content-type") || "").includes("text/event-stream")) {
    let message = `Błąd serwera proxy (HTTP ${res.status})`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) message = json.error;
    } catch {
      // brak JSON-a
    }
    throw new ProviderApiError(message, res.status);
  }
  const out: DirectStreamResult = { tokens: null, inputTokens: null, outputTokens: null, truncated: false };
  let completed = false;
  await readSse(
    res,
    (event) => {
      if (event.type === "error") {
        throw new ProviderApiError(
          typeof event.message === "string" ? event.message : "Błąd strumienia odpowiedzi",
          typeof event.status === "number" ? event.status : 500
        );
      }
      if (event.type === "delta" && typeof event.text === "string") onDelta(event.text);
      if (event.type === "done") {
        completed = true;
        out.truncated = event.truncated === true;
        if (typeof event.tokens === "number") out.tokens = event.tokens;
        if (typeof event.inputTokens === "number") out.inputTokens = event.inputTokens;
        if (typeof event.outputTokens === "number") out.outputTokens = event.outputTokens;
      }
    },
    p.signal
  );
  if (!completed) {
    throw new ProviderApiError("Połączenie z dostawcą zostało przerwane przed końcem odpowiedzi.", 502);
  }
  return out;
}

export async function streamFromModel(params: StreamParams): Promise<StreamResult> {
  const { model, history, systemPrompt, keys, signal, onChunk } = params;
  const start = performance.now();
  const apiKey = model.provider === "ollama" ? "" : keys[model.provider] ?? "";
  const typer = createSmoothTextStreamer(onChunk, signal);

  let result: DirectStreamResult;
  try {
    try {
      result = await streamDirect({
        provider: model.provider,
        modelId: model.id,
        history,
        systemPrompt,
        apiKey,
        signal,
        acceptsImages: model.vision !== false,
        onDelta: (t) => typer.push(t),
      });
    } catch (err) {
      // Proxy pomaga tylko wtedy, gdy zapytanie nie dotarło do dostawcy (np. CORS) i nic jeszcze nie wyświetlono.
      const canProxy =
        err instanceof ProviderApiError &&
        err.status === NETWORK_ERROR_STATUS &&
        model.provider !== "ollama" &&
        getConfiguredApiBaseUrl() !== "";
      if (!canProxy) throw err;
      result = await streamViaProxy(params, apiKey, (t) => typer.push(t));
    }
  } catch (err) {
    typer.abortCleanup();
    throw err;
  }

  const ms = Math.round(performance.now() - start);
  let reply = await typer.finish();
  if (!reply) reply = "(Brak treści odpowiedzi)";
  if (result.truncated) reply += TRUNCATED_NOTE;
  return {
    reply,
    tokens: result.tokens,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    ms,
  };
}

export async function fetchOllamaLocalModels(): Promise<string[]> {
  return listOllamaModels();
}

/** Lista modeli pobrana wprost od dostawcy (kluczem użytkownika). */
export async function fetchAvailableModels(provider: string, apiKey: string): Promise<string[]> {
  const key = apiKey.trim();
  if (!key) throw new ProviderApiError("Brak klucza API.", 401);
  const source = MODEL_LISTS[provider];
  if (!source) return [];
  let res: Response;
  try {
    res = await fetch(source.url, { headers: source.headers(key), signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new ProviderApiError(
      `Nie można pobrać listy modeli od ${provider} (brak sieci albo blokada przeglądarki).`,
      NETWORK_ERROR_STATUS
    );
  }
  if (!res.ok) {
    throw new ProviderApiError(`Nie udało się pobrać modeli od ${provider} (sprawdź klucz, HTTP ${res.status}).`, res.status);
  }
  return source.pick(await res.json()).sort();
}
