import "dotenv/config";
import express, { type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type AllowedProvider =
  | "openai"
  | "anthropic"
  | "gemini"
  | "groq"
  | "openrouter"
  | "nvidia"
  | "mistral"
  | "ollama";

interface ChatHistoryMessage {
  role: "user" | "assistant";
  content: string;
}

interface StreamChatBody {
  provider: AllowedProvider;
  modelId: string;
  history: ChatHistoryMessage[];
  systemPrompt?: string;
}

const ALLOWED_PROVIDERS = new Set<AllowedProvider>([
  "openai",
  "anthropic",
  "gemini",
  "groq",
  "openrouter",
  "nvidia",
  "mistral",
  "ollama",
]);

const OPENAI_COMPAT_ENDPOINTS: Record<
  "openai" | "groq" | "openrouter" | "nvidia" | "mistral" | "ollama",
  string
> = {
  openai: "https://api.openai.com/v1/chat/completions",
  groq: "https://api.groq.com/openai/v1/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
  nvidia: "https://integrate.api.nvidia.com/v1/chat/completions",
  mistral: "https://api.mistral.ai/v1/chat/completions",
  ollama: "http://127.0.0.1:11434/v1/chat/completions",
};

function sendSseEvent(res: Response, payload: Record<string, unknown>) {
  if (!res.writableEnded) {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  }
}

function normalizeAnthropicMessages(history: ChatHistoryMessage[]): ChatHistoryMessage[] {
  const merged: ChatHistoryMessage[] = [];
  for (const item of history) {
    const content = item.content.trim();
    if (!content) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.role === item.role) {
      prev.content = `${prev.content}\n\n${content}`;
    } else {
      merged.push({ role: item.role, content });
    }
  }
  if (merged.length > 0 && merged[0].role !== "user") {
    merged.unshift({ role: "user", content: "(Kontekst rozmowy)" });
  }
  return merged;
}

async function readUpstreamSse(
  response: globalThis.Response,
  onEvent: (data: Record<string, unknown>, eventName?: string) => void,
  signal: AbortSignal
): Promise<void> {
  if (!response.body) {
    throw new Error("Brak strumienia odpowiedzi od dostawcy.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let currentEvent = "";

  try {
    while (true) {
      if (signal.aborted) break;
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) {
          currentEvent = "";
          continue;
        }
        if (line.startsWith("event:")) {
          currentEvent = line.slice(6).trim();
          continue;
        }
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const parsed = JSON.parse(payload) as Record<string, unknown>;
          onEvent(parsed, currentEvent || undefined);
        } catch {
          // Ignore non-JSON SSE keepalive comments
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function extractHttpStatus(err: unknown): number {
  if (err && typeof err === "object") {
    const record = err as Record<string, unknown>;
    if (typeof record.status === "number") return record.status;
    if (typeof record.code === "number" && record.code >= 400 && record.code <= 599) {
      return record.code;
    }
  }
  return 500;
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.get("/api/providers/openrouter-free", async (_req, res) => {
    try {
      const upstream = await fetch("https://openrouter.ai/api/v1/models", {
        signal: AbortSignal.timeout(10000),
      });
      if (!upstream.ok) {
        return res.status(upstream.status).json({ error: `HTTP ${upstream.status}` });
      }
      const json = (await upstream.json()) as {
        data?: Array<{
          id: string;
          name?: string;
          context_length?: number;
          pricing?: { prompt?: string; completion?: string };
        }>;
      };
      const free = (json.data ?? []).filter(
        (m) =>
          m.id.endsWith(":free") &&
          m.pricing &&
          Number.parseFloat(m.pricing.prompt ?? "1") === 0 &&
          Number.parseFloat(m.pricing.completion ?? "1") === 0
      );
      return res.json({ models: free });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : "Nie udało się pobrać listy modeli OpenRouter",
      });
    }
  });

  app.get("/api/providers/ollama-tags", async (_req, res) => {
    try {
      const upstream = await fetch("http://127.0.0.1:11434/api/tags", {
        signal: AbortSignal.timeout(2500),
      });
      if (!upstream.ok) {
        return res
          .status(upstream.status)
          .json({ error: "Nie wykryto serwera Ollama (port 11434)" });
      }
      const json = (await upstream.json()) as { models?: Array<{ name: string }> };
      return res.json({ models: (json.models ?? []).map((m) => m.name) });
    } catch {
      return res
        .status(503)
        .json({ error: "Brak połączenia z lokalną Ollamą (localhost:11434)" });
    }
  });

  app.post("/api/chat/stream", async (req: Request, res: Response) => {
    const body = req.body as Partial<StreamChatBody> | undefined;
    const provider = body?.provider;
    const modelId = typeof body?.modelId === "string" ? body.modelId.trim() : "";
    const systemPrompt = typeof body?.systemPrompt === "string" ? body.systemPrompt.trim() : "";
    const rawHistory = Array.isArray(body?.history) ? body.history : [];
    const userApiKey = req.header("x-provider-key")?.trim() ?? "";

    if (!provider || !ALLOWED_PROVIDERS.has(provider)) {
      return res.status(400).json({ error: "Nieobsługiwany dostawca modelu." });
    }
    if (!modelId || modelId.length > 160) {
      return res.status(400).json({ error: "Nieprawidłowy identyfikator modelu." });
    }
    const history: ChatHistoryMessage[] = rawHistory
      .filter(
        (m): m is ChatHistoryMessage =>
          Boolean(m) &&
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string"
      )
      .map((m) => ({ role: m.role, content: m.content }));

    if (history.length === 0) {
      return res.status(400).json({ error: "Historia rozmowy jest pusta." });
    }

    if (provider !== "ollama" && !userApiKey) {
      return res.status(401).json({
        error: `Brak klucza API dla dostawcy ${provider.toUpperCase()}. Dodaj go w ustawieniach kluczy.`,
      });
    }

    const abortController = new AbortController();
    req.on("close", () => {
      abortController.abort();
    });

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    try {
      if (provider === "gemini") {
        const ai = new GoogleGenAI({
          apiKey: userApiKey,
          httpOptions: {
            headers: {
              "User-Agent": "aistudio-build",
            },
          },
        });
        const contents = history.map((msg) => ({
          role: msg.role === "assistant" ? "model" : "user",
          parts: [{ text: msg.content }],
        }));

        const stream = await ai.models.generateContentStream({
          model: modelId,
          contents,
          config: systemPrompt ? { systemInstruction: systemPrompt } : undefined,
        });

        let totalTokens = 0;
        for await (const chunk of stream) {
          if (abortController.signal.aborted) break;
          const text = chunk.text ?? "";
          if (text) {
            sendSseEvent(res, { type: "delta", text });
          }
          if (chunk.usageMetadata?.totalTokenCount) {
            totalTokens = chunk.usageMetadata.totalTokenCount;
          }
        }
        sendSseEvent(res, { type: "done", tokens: totalTokens });
        res.write("data: [DONE]\n\n");
        return res.end();
      }

      if (provider === "anthropic") {
        const messages = normalizeAnthropicMessages(history);
        const payload: Record<string, unknown> = {
          model: modelId,
          max_tokens: 4096,
          messages,
          stream: true,
        };
        if (systemPrompt) {
          payload.system = systemPrompt;
        }

        const upstream = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": userApiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify(payload),
          signal: abortController.signal,
        });

        if (!upstream.ok) {
          const errJson = (await upstream.json().catch(() => ({}))) as {
            error?: { message?: string };
            message?: string;
          };
          sendSseEvent(res, {
            type: "error",
            status: upstream.status,
            message: errJson.error?.message || errJson.message || `HTTP ${upstream.status}`,
          });
          return res.end();
        }

        let inputTokens = 0;
        let outputTokens = 0;

        await readUpstreamSse(
          upstream,
          (event, eventName) => {
            if (eventName === "error" || event.type === "error") {
              const errObj = event.error as { message?: string } | undefined;
              throw new Error(errObj?.message || "Błąd strumienia Anthropic");
            }
            if (event.type === "message_start") {
              const msg = event.message as { usage?: { input_tokens?: number } } | undefined;
              if (msg?.usage?.input_tokens) inputTokens = msg.usage.input_tokens;
            }
            if (event.type === "content_block_delta") {
              const delta = event.delta as { type?: string; text?: string } | undefined;
              if (delta?.type === "text_delta" && delta.text) {
                sendSseEvent(res, { type: "delta", text: delta.text });
              }
            }
            if (event.type === "message_delta") {
              const usage = event.usage as { output_tokens?: number } | undefined;
              if (usage?.output_tokens) outputTokens = usage.output_tokens;
            }
          },
          abortController.signal
        );

        sendSseEvent(res, { type: "done", tokens: inputTokens + outputTokens });
        res.write("data: [DONE]\n\n");
        return res.end();
      }

      // OpenAI & OpenAI-compatible providers (openai, groq, openrouter, nvidia, mistral, ollama)
      const endpoint = OPENAI_COMPAT_ENDPOINTS[provider];
      const messages = systemPrompt
        ? [{ role: "system" as const, content: systemPrompt }, ...history]
        : history;

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (provider !== "ollama") {
        headers.Authorization = `Bearer ${userApiKey}`;
      }
      if (provider === "openrouter") {
        const origin = req.get("origin") || process.env.APP_URL || "http://localhost:3000";
        headers["HTTP-Referer"] = origin;
        headers["X-Title"] = "Kaskada AI";
      }

      const payload: Record<string, unknown> = {
        model: modelId,
        messages,
        stream: true,
      };
      if (provider === "openai" || provider === "groq") {
        payload.stream_options = { include_usage: true };
      }

      const upstream = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: abortController.signal,
      });

      if (!upstream.ok) {
        const errJson = (await upstream.json().catch(() => ({}))) as {
          error?: { message?: string };
          message?: string;
          detail?: string;
        };
        sendSseEvent(res, {
          type: "error",
          status: upstream.status,
          message:
            errJson.error?.message ||
            errJson.message ||
            errJson.detail ||
            `HTTP ${upstream.status}`,
        });
        return res.end();
      }

      let totalTokens = 0;
      await readUpstreamSse(
        upstream,
        (event) => {
          const errObj = event.error as { message?: string; code?: number } | undefined;
          if (errObj) {
            const err = new Error(errObj.message || "Błąd strumienia dostawcy") as Error & {
              status?: number;
            };
            err.status = typeof errObj.code === "number" ? errObj.code : 429;
            throw err;
          }
          const choices = event.choices as
            | Array<{ delta?: { content?: string } }>
            | undefined;
          const delta = choices?.[0]?.delta?.content ?? "";
          if (delta) {
            sendSseEvent(res, { type: "delta", text: delta });
          }
          const usage =
            (event.usage as { total_tokens?: number } | undefined) ||
            (event.x_groq as { usage?: { total_tokens?: number } } | undefined)?.usage;
          if (usage?.total_tokens) {
            totalTokens = usage.total_tokens;
          }
        },
        abortController.signal
      );

      sendSseEvent(res, { type: "done", tokens: totalTokens });
      res.write("data: [DONE]\n\n");
      return res.end();
    } catch (err) {
      if (abortController.signal.aborted) {
        return res.end();
      }
      const status = extractHttpStatus(err);
      const message = err instanceof Error ? err.message : "Nieznany błąd po stronie serwera";
      sendSseEvent(res, { type: "error", status, message });
      return res.end();
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      const indexPath = path.join(distDir, "index.html");
      if (fs.existsSync(indexPath)) {
        return res.sendFile(indexPath);
      }
      return res.status(404).send("Brak zbudowanych plików aplikacji.");
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

void createApp();
