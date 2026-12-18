import { contextWindowFor, planCompaction, type CompactPlan, SUMMARY_SYSTEM_PROMPT, transcriptForSummary, withSummary } from "../utils/contextWindow";
import type { ApiHistoryItem, ApiKeys, ModelConfig } from "../types";
import { getConfiguredApiBaseUrl, buildApiUrl, shouldProbeBackend } from "./apiBase";
import { buildSearchContext, formatSources, isWebSearchOn, providerSupportsWebSearch, searchFree, type WebSource } from "../utils/webSearch";
import {
  listOllamaModels,
  NETWORK_ERROR_STATUS,
  sanitizeHistoryForModel,
  streamDirect,
  type DirectStreamResult,
} from "./directProviders";
import { classifyProviderError, formatProviderErrorMessage, ProviderApiError } from "./errors";
import { MODEL_LISTS } from "./modelLists";
import { readSse } from "./sse";

export { ProviderApiError };

let serverReachable: boolean | null = null;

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
  /** Wewnętrzne: pomija automatyczne streszczanie (używane przy samym streszczaniu). */
  noCompact?: boolean;
}

export interface StreamResult {
  reply: string;
  tokens: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  ms: number;
}

/** Serwer proxy (Gemini zawsze przez serwer; inne modele jako fallback przy blokadzie CORS). */
async function streamViaProxy(
  p: StreamParams,
  apiKey: string,
  onDelta: (text: string) => void
): Promise<DirectStreamResult> {
  const trimmedKey = apiKey.trim();
  const sanitizedHistory = sanitizeHistoryForModel(p.history, p.model.vision !== false);
  let res: Response;
  try {
    res = await fetch(buildApiUrl("/api/chat/stream"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(trimmedKey ? { "x-provider-key": trimmedKey } : {}),
      },
      body: JSON.stringify({
        provider: p.model.provider,
        modelId: p.model.id,
        history: sanitizedHistory,
        systemPrompt: p.systemPrompt,
      }),
      signal: p.signal,
    });
  } catch (err) {
    if (p.signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) throw err;
    throw new ProviderApiError(
      "Nie można połączyć się z serwerem aplikacji (/api/chat/stream).",
      NETWORK_ERROR_STATUS
    );
  }
  if (!res.ok || !(res.headers.get("content-type") || "").includes("text/event-stream")) {
    let rawBody = "";
    try {
      rawBody = await res.text();
    } catch {
      // brak treści
    }
    const message = rawBody
      ? formatProviderErrorMessage(rawBody, res.status)
      : `Błąd serwera proxy (HTTP ${res.status})`;
    throw new ProviderApiError(message, res.status);
  }
  const out: DirectStreamResult = { tokens: null, inputTokens: null, outputTokens: null, truncated: false };
  let completed = false;
  await readSse(
    res,
    (event) => {
      if (event.type === "error") {
        const status = typeof event.status === "number" ? event.status : 500;
        throw new ProviderApiError(
          formatProviderErrorMessage(
            typeof event.message === "string" ? event.message : "Błąd strumienia odpowiedzi",
            status
          ),
          status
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

const summaryCache = new Map<string, string>();

/** Gdy historia zbliża się do okna kontekstu modelu, starszą część zastępujemy streszczeniem wykonanym tym samym modelem. */
async function compactHistory(params: StreamParams, plan: CompactPlan): Promise<StreamParams> {
  const transcript = transcriptForSummary(plan.older);
  const cacheKey = `${params.model.id}|${transcript.length}|${transcript.slice(0, 200)}|${transcript.slice(-200)}`;
  let summary = summaryCache.get(cacheKey);
  if (!summary) {
    try {
      const res = await streamFromModel({
        ...params,
        history: [{ role: "user", content: `Streść tę rozmowę:\n\n${transcript}` }],
        systemPrompt: SUMMARY_SYSTEM_PROMPT,
        onChunk: () => {},
        noCompact: true,
      });
      summary = res.reply.trim();
    } catch {
      return params;
    }
    if (!summary || summary.startsWith("(Brak")) return params;
    summaryCache.set(cacheKey, summary);
    if (summaryCache.size > 20) summaryCache.delete(summaryCache.keys().next().value as string);
  }
  return { ...params, history: withSummary(summary, plan.recent) };
}

export async function streamFromModel(rawParams: StreamParams): Promise<StreamResult> {
  // Bez potrzeby streszczania nie dokładamy żadnego await — zachowanie (w tym przerwanie przed startem) zostaje bez zmian.
  const plan = rawParams.noCompact ? null : planCompaction(rawParams.history, contextWindowFor(rawParams.model), rawParams.systemPrompt);
  const params = plan ? await compactHistory(rawParams, plan) : rawParams;
  const { model, history, systemPrompt, keys, signal, onChunk } = params;
  const start = performance.now();
  const apiKey = model.provider === "ollama" ? "" : keys[model.provider] ?? "";
  const typer = createSmoothTextStreamer(onChunk, signal);

  // Dostawcy bez własnego wyszukiwania dostają wyniki z Wikipedii dołączone do ostatniego pytania.
  let effectiveParams = params;
  let wikiSources: WebSource[] = [];
  if (isWebSearchOn() && !providerSupportsWebSearch(model.provider) && model.provider !== "ollama") {
    const lastUserIdx = [...history].map((h) => h.role).lastIndexOf("user");
    if (lastUserIdx >= 0) {
      const found = await searchFree(history[lastUserIdx].content, signal);
      const context = buildSearchContext(found);
      if (context) {
        wikiSources = found.map((r) => ({ title: /wikipedia\.org/.test(r.url) ? `${r.title} — Wikipedia` : r.title, url: r.url }));
        const patched = history.map((h, i) => (i === lastUserIdx ? { ...h, content: `${context}\n\n[PYTANIE]\n${h.content}` } : h));
        effectiveParams = { ...params, history: patched };
      }
    }
  }

  let result: DirectStreamResult;
  try {
    if (model.provider === "gemini") {
      result = await streamViaProxy(effectiveParams, apiKey, (t) => typer.push(t));
    } else {
      try {
        result = await streamDirect({
          provider: model.provider,
          modelId: model.id,
          history: effectiveParams.history,
          systemPrompt,
          apiKey,
          signal,
          acceptsImages: model.vision !== false,
          onDelta: (t) => typer.push(t),
        });
      } catch (err) {
        // Proxy pomaga tylko wtedy, gdy zapytanie nie dotarło do dostawcy (np. CORS) i nic jeszcze nie wyświetlono.
        const hasBackend = serverReachable === true || getConfiguredApiBaseUrl() !== "";
        const canProxy =
          err instanceof ProviderApiError &&
          err.status === NETWORK_ERROR_STATUS &&
          model.provider !== "ollama" &&
          hasBackend;
        if (!canProxy) throw err;
        result = await streamViaProxy(effectiveParams, apiKey, (t) => typer.push(t));
      }
    }
  } catch (err) {
    typer.abortCleanup();
    throw err;
  }

  const ms = Math.round(performance.now() - start);
  let reply = await typer.finish();
  if (!reply) reply = "(Brak treści odpowiedzi)";
  if (wikiSources.length > 0) reply += formatSources(wikiSources);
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

export async function checkServerCapabilities(): Promise<{
  serverAvailable: boolean;
  geminiReady: boolean;
}> {
  if (!shouldProbeBackend()) {
    serverReachable = false;
    return { serverAvailable: false, geminiReady: false };
  }
  try {
    const res = await fetch(buildApiUrl("/api/health"), {
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) {
      serverReachable = false;
      return { serverAvailable: false, geminiReady: false };
    }
    const json = (await res.json()) as { ok?: boolean; geminiReady?: boolean };
    const serverAvailable = Boolean(json.ok);
    serverReachable = serverAvailable;
    return {
      serverAvailable,
      geminiReady: Boolean(json.ok && json.geminiReady),
    };
  } catch {
    serverReachable = false;
    return { serverAvailable: false, geminiReady: false };
  }
}

function ollamaHasModel(installed: string[], modelId: string): boolean {
  const target = modelId.trim().toLowerCase();
  return installed.some((tag) => {
    const lower = tag.trim().toLowerCase();
    return lower === target || lower === `${target}:latest` || lower.split(":")[0] === target;
  });
}

/** Sprawdza dostępność modeli NVIDIA (np. DeepSeek) oraz lokalnej Ollamy (np. qwen3). */
export async function probeProviderAvailability(
  models: ModelConfig[],
  serverAvailable = serverReachable === true
): Promise<Record<string, string>> {
  const issues: Record<string, string> = {};
  const nvidiaModels = models.filter((m) => m.enabled && m.provider === "nvidia");
  const ollamaModels = models.filter((m) => m.enabled && m.provider === "ollama");

  const checkNvidia = async () => {
    if (nvidiaModels.length === 0) return;
    const hasBackend = serverAvailable || getConfiguredApiBaseUrl() !== "";
    if (hasBackend) {
      try {
        const res = await fetch(buildApiUrl("/api/providers/nvidia-models"), {
          signal: AbortSignal.timeout(4_500),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          models?: string[];
          error?: string;
        };
        if (res.ok && data.ok && Array.isArray(data.models)) {
          const available = new Set(data.models);
          for (const m of nvidiaModels) {
            if (!available.has(m.id)) {
              issues[m.id] = `Model „${m.id}” nie jest dostępny w katalogu NVIDIA NIM.`;
            }
          }
          return;
        }
        const reason = data.error || `API NVIDIA NIM odpowiedziało błędem (HTTP ${res.status}).`;
        for (const m of nvidiaModels) issues[m.id] = reason;
        return;
      } catch {
        for (const m of nvidiaModels) {
          issues[m.id] = "Brak połączenia z API NVIDIA NIM przez serwer.";
        }
        return;
      }
    }

    try {
      const res = await fetch("https://integrate.api.nvidia.com/v1/models", {
        signal: AbortSignal.timeout(3_500),
      });
      if (!res.ok) {
        for (const m of nvidiaModels) {
          issues[m.id] = `API NVIDIA NIM odpowiedziało błędem (HTTP ${res.status}).`;
        }
        return;
      }
      const data = (await res.json()) as { data?: Array<{ id: string }> };
      const available = new Set((data.data ?? []).map((item) => item.id));
      for (const m of nvidiaModels) {
        if (!available.has(m.id)) {
          issues[m.id] = `Model „${m.id}” nie jest dostępny w katalogu NVIDIA NIM.`;
        }
      }
    } catch {
      for (const m of nvidiaModels) {
        issues[m.id] =
          "API NVIDIA blokuje zapytania z przeglądarki (CORS) bez skonfigurowanego serwera proxy.";
      }
    }
  };

  const checkOllama = async () => {
    if (ollamaModels.length === 0) return;
    let installed: string[] | null = null;
    try {
      installed = await listOllamaModels();
    } catch {
      const isLocalHost =
        typeof window !== "undefined" &&
        (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
      if (serverAvailable && isLocalHost) {
        try {
          const res = await fetch(buildApiUrl("/api/providers/ollama-tags"), {
            signal: AbortSignal.timeout(2_500),
          });
          if (res.ok) {
            const json = (await res.json()) as { models?: string[] };
            if (Array.isArray(json.models)) installed = json.models;
          }
        } catch {
          // brak lokalnej Ollamy
        }
      }
    }

    if (!installed) {
      for (const m of ollamaModels) {
        issues[m.id] = "Brak połączenia z lokalną Ollamą (localhost:11434).";
      }
      return;
    }

    for (const m of ollamaModels) {
      if (!ollamaHasModel(installed, m.id)) {
        issues[m.id] = `Model „${m.id}” nie jest pobrany w Ollamie (uruchom: ollama pull ${m.id}).`;
      }
    }
  };

  await Promise.all([checkNvidia(), checkOllama()]);
  return issues;
}

async function fetchModelsViaServer(provider: string, key: string): Promise<string[]> {
  let res: Response;
  try {
    res = await fetch(buildApiUrl("/api/models/fetch"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, apiKey: key }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new ProviderApiError(
      `Nie można pobrać listy modeli od ${provider} z serwera aplikacji.`,
      NETWORK_ERROR_STATUS
    );
  }
  if (!res.ok) {
    let message = `Nie udało się pobrać modeli od ${provider} (HTTP ${res.status}).`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) message = json.error;
    } catch {
      // brak JSON-a
    }
    throw new ProviderApiError(message, res.status);
  }
  const json = (await res.json()) as { models?: string[] };
  return Array.isArray(json.models) ? json.models : [];
}

/** Lista modeli pobrana z serwera (Gemini) albo wprost od dostawcy (kluczem użytkownika). */
export async function fetchAvailableModels(provider: string, apiKey: string): Promise<string[]> {
  const key = apiKey.trim();
  if (provider === "gemini") {
    return fetchModelsViaServer(provider, key);
  }
  if (!key) throw new ProviderApiError("Brak klucza API.", 401);
  const source = MODEL_LISTS[provider];
  if (!source) return [];
  let res: Response;
  try {
    res = await fetch(source.url, { headers: source.headers(key), signal: AbortSignal.timeout(10_000) });
  } catch {
    if (getConfiguredApiBaseUrl() !== "") {
      return fetchModelsViaServer(provider, key);
    }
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
