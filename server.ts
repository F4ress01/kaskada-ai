import "dotenv/config";
import express, { type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";
import { isOriginAllowed, parseAllowedOrigins } from "./src/services/cors.ts";
import { formatProviderErrorMessage } from "./src/services/errors.ts";
import { MODEL_LISTS } from "./src/services/modelLists.ts";
import { readSse } from "./src/services/sse.ts";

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

interface ValidatedImageAttachment {
  kind: "image";
  name: string;
  mimeType: string;
  dataUrl: string;
  base64Data: string;
}

interface ValidatedTextAttachment {
  kind: "text";
  name: string;
  textContent: string;
}

type ValidatedAttachment = ValidatedImageAttachment | ValidatedTextAttachment;

interface ChatHistoryMessage {
  role: "user" | "assistant";
  content: string;
  attachments: ValidatedAttachment[];
}

interface StreamChatBody {
  provider: AllowedProvider;
  modelId: string;
  history: Array<{
    role?: unknown;
    content?: unknown;
    attachments?: unknown;
  }>;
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

const DATA_URL_IMAGE_RE = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/;

const GEMINI_MODEL_LIST = {
  url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
  headers: (key: string): Record<string, string> => ({ "x-goog-api-key": key }),
  pick: (json: unknown): string[] => {
    const models =
      (json as { models?: Array<{ name: string; supportedGenerationMethods?: string[] }> }).models ?? [];
    return models
      .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
      .map((m) => m.name.replace(/^models\//, ""));
  },
};

function validateAttachments(raw: unknown): ValidatedAttachment[] {
  if (!Array.isArray(raw)) return [];
  const valid: ValidatedAttachment[] = [];

  for (const item of raw.slice(0, 6)) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const name =
      typeof record.name === "string" ? record.name.slice(0, 200) : "zalacznik";

    if (record.kind === "image" && typeof record.dataUrl === "string") {
      const match = record.dataUrl.match(DATA_URL_IMAGE_RE);
      if (!match) continue;
      const mimeType = match[1];
      const base64Data = match[2];
      // Approximate decoded byte limit ~ 5 MB
      if (base64Data.length > 7_000_000) continue;
      valid.push({
        kind: "image",
        name,
        mimeType,
        dataUrl: record.dataUrl,
        base64Data,
      });
    } else if (record.kind === "text" && typeof record.textContent === "string") {
      valid.push({
        kind: "text",
        name,
        textContent: record.textContent.slice(0, 200_000),
      });
    }
  }

  return valid;
}

function buildTextWithFileAttachments(msg: ChatHistoryMessage): string {
  const textAttachments = msg.attachments.filter(
    (a): a is ValidatedTextAttachment => a.kind === "text"
  );
  if (textAttachments.length === 0) return msg.content;
  const blocks = textAttachments.map(
    (att) => `[Załącznik: ${att.name}]\n\`\`\`\n${att.textContent}\n\`\`\``
  );
  return msg.content.trim()
    ? `${msg.content.trim()}\n\n${blocks.join("\n\n")}`
    : blocks.join("\n\n");
}

function sendSseEvent(res: Response, payload: Record<string, unknown>) {
  if (!res.writableEnded) {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  }
}

type AnthropicContentBlock =
  | { type: "text"; text: string }
  | {
      type: "image";
      source: { type: "base64"; media_type: string; data: string };
    };

function buildAnthropicContent(msg: ChatHistoryMessage): AnthropicContentBlock[] {
  const blocks: AnthropicContentBlock[] = [];
  for (const att of msg.attachments) {
    if (att.kind === "image") {
      blocks.push({
        type: "image",
        source: {
          type: "base64",
          media_type: att.mimeType,
          data: att.base64Data,
        },
      });
    }
  }
  const combinedText = buildTextWithFileAttachments(msg).trim();
  if (combinedText) {
    blocks.push({ type: "text", text: combinedText });
  } else if (blocks.length > 0) {
    blocks.push({ type: "text", text: "(Załączono obraz)" });
  }
  return blocks;
}

function normalizeAnthropicMessages(
  history: ChatHistoryMessage[]
): Array<{ role: "user" | "assistant"; content: AnthropicContentBlock[] }> {
  const merged: Array<{ role: "user" | "assistant"; content: AnthropicContentBlock[] }> = [];
  for (const item of history) {
    const blocks = buildAnthropicContent(item);
    if (blocks.length === 0) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.role === item.role) {
      prev.content.push(...blocks);
    } else {
      merged.push({ role: item.role, content: blocks });
    }
  }
  if (merged.length > 0 && merged[0].role !== "user") {
    merged.unshift({
      role: "user",
      content: [{ type: "text", text: "(Kontekst rozmowy)" }],
    });
  }
  return merged;
}

function buildOpenAiCompatMessage(msg: ChatHistoryMessage): {
  role: "user" | "assistant";
  content:
    | string
    | Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string } }
      >;
} {
  const combinedText = buildTextWithFileAttachments(msg);
  const images = msg.attachments.filter(
    (a): a is ValidatedImageAttachment => a.kind === "image"
  );
  if (images.length === 0 || msg.role === "assistant") {
    return { role: msg.role, content: combinedText };
  }
  return {
    role: msg.role,
    content: [
      { type: "text", text: combinedText.trim() || "(Załączono obraz)" },
      ...images.map((img) => ({
        type: "image_url" as const,
        image_url: { url: img.dataUrl },
      })),
    ],
  };
}

function extractHttpStatus(err: unknown): number {
  if (err && typeof err === "object") {
    const record = err as Record<string, unknown>;
    if (typeof record.status === "number") return record.status;
    if (typeof record.statusCode === "number") return record.statusCode;
    if (typeof record.code === "number" && record.code >= 400 && record.code <= 599) {
      return record.code;
    }
  }
  return 500;
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: "16mb" }));

  const allowedOrigins = parseAllowedOrigins(process.env.CORS_ORIGIN || process.env.ALLOWED_ORIGINS);
  app.use("/api", (req, res, next) => {
    const origin = req.headers.origin;
    res.setHeader("Vary", "Origin");
    if (origin && isOriginAllowed(origin, allowedOrigins, process.env.APP_URL)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-provider-key");
      res.setHeader("Access-Control-Max-Age", "86400");
    }
    if (req.method === "OPTIONS") {
      return res.status(204).end();
    }
    return next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      geminiReady: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  });

  app.post("/api/models/fetch", async (req: Request, res: Response) => {
    const { provider, apiKey } = (req.body || {}) as { provider?: string; apiKey?: string };
    const userKey = typeof apiKey === "string" ? apiKey.trim() : "";
    const key = provider === "gemini" ? userKey || process.env.GEMINI_API_KEY?.trim() || "" : userKey;
    if (!provider || !key) {
      return res.status(400).json({ error: "Brak dostawcy lub klucza API." });
    }

    try {
      const source = provider === "gemini" ? GEMINI_MODEL_LIST : MODEL_LISTS[provider];
      if (!source) return res.json({ models: [] });
      const upstream = await fetch(source.url, {
        headers: source.headers(key),
        signal: AbortSignal.timeout(10_000),
      });
      if (!upstream.ok) {
        return res
          .status(upstream.status)
          .json({ error: `Nie udało się pobrać modeli od ${provider} (sprawdź klucz).` });
      }
      return res.json({ models: source.pick(await upstream.json()).sort() });
    } catch {
      return res.status(500).json({ error: "Błąd podczas łączenia z API dostawcy." });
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

  app.get("/api/providers/nvidia-models", async (_req, res) => {
    try {
      const upstream = await fetch("https://integrate.api.nvidia.com/v1/models", {
        signal: AbortSignal.timeout(4000),
      });
      if (!upstream.ok) {
        return res.status(upstream.status).json({
          ok: false,
          error: `API NVIDIA NIM odpowiedziało błędem (HTTP ${upstream.status}).`,
          models: [],
        });
      }
      const json = (await upstream.json()) as { data?: Array<{ id: string }> };
      return res.json({
        ok: true,
        models: (json.data ?? []).map((m) => m.id),
      });
    } catch {
      return res.status(503).json({
        ok: false,
        error: "Brak połączenia z API NVIDIA NIM.",
        models: [],
      });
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
        (m) =>
          Boolean(m) &&
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string"
      )
      .map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content as string,
        attachments: validateAttachments(m.attachments),
      }))
      .filter((m) => m.content.trim().length > 0 || m.attachments.length > 0);

    if (history.length === 0) {
      return res.status(400).json({ error: "Historia rozmowy jest pusta." });
    }

    const effectiveKey =
      provider === "gemini" ? userApiKey || process.env.GEMINI_API_KEY?.trim() || "" : userApiKey;

    if (provider !== "ollama" && !effectiveKey) {
      return res.status(401).json({
        error: `Brak klucza API dla dostawcy ${provider.toUpperCase()}. Dodaj go w ustawieniach kluczy.`,
      });
    }

    const abortController = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    try {
      if (provider === "gemini") {
        const ai = new GoogleGenAI({
          apiKey: effectiveKey,
          httpOptions: {
            headers: {
              "User-Agent": "aistudio-build",
            },
          },
        });
        const contents = history.map((msg) => {
          const parts: Array<
            { text: string } | { inlineData: { mimeType: string; data: string } }
          > = [];
          for (const att of msg.attachments) {
            if (att.kind === "image") {
              parts.push({
                inlineData: {
                  mimeType: att.mimeType,
                  data: att.base64Data,
                },
              });
            }
          }
          const combinedText = buildTextWithFileAttachments(msg).trim();
          parts.push({ text: combinedText || "(Załączono obraz)" });
          return {
            role: msg.role === "assistant" ? "model" : "user",
            parts,
          };
        });

        const geminiConfig: { systemInstruction?: string; abortSignal: AbortSignal } = {
          abortSignal: abortController.signal,
        };
        if (systemPrompt) {
          geminiConfig.systemInstruction = systemPrompt;
        }

        const stream = await ai.models.generateContentStream({
          model: modelId,
          contents,
          config: geminiConfig,
        });

        let inputTokens: number | null = null;
        let outputTokens: number | null = null;
        let totalTokens: number | null = null;
        let emittedChars = 0;
        let blockReason: string | undefined;
        let truncated = false;

        for await (const chunk of stream) {
          if (abortController.signal.aborted) break;
          const parts = chunk.candidates?.[0]?.content?.parts;
          let text = "";
          if (Array.isArray(parts) && parts.length > 0) {
            for (const part of parts) {
              if (typeof part.text === "string" && !part.thought) {
                text += part.text;
              }
            }
          } else if (typeof chunk.text === "string") {
            text = chunk.text;
          }
          if (text) {
            emittedChars += text.length;
            sendSseEvent(res, { type: "delta", text });
          }
          if (String(chunk.candidates?.[0]?.finishReason) === "MAX_TOKENS") truncated = true;
          if (chunk.promptFeedback?.blockReason) {
            blockReason = String(chunk.promptFeedback.blockReason);
          }
          if (chunk.usageMetadata) {
            if (typeof chunk.usageMetadata.promptTokenCount === "number") {
              inputTokens = chunk.usageMetadata.promptTokenCount;
            }
            if (typeof chunk.usageMetadata.candidatesTokenCount === "number") {
              outputTokens = chunk.usageMetadata.candidatesTokenCount;
            }
            if (typeof chunk.usageMetadata.totalTokenCount === "number") {
              totalTokens = chunk.usageMetadata.totalTokenCount;
            }
          }
        }
        if (emittedChars === 0 && blockReason && !abortController.signal.aborted) {
          sendSseEvent(res, {
            type: "error",
            status: 400,
            message: `Odpowiedź zablokowana przez filtry bezpieczeństwa Gemini (${blockReason}).`,
          });
          return res.end();
        }
        sendSseEvent(res, {
          type: "done",
          tokens: totalTokens,
          inputTokens,
          outputTokens,
          truncated,
        });
        res.write("data: [DONE]\n\n");
        return res.end();
      }

      if (provider === "anthropic") {
        const messages = normalizeAnthropicMessages(history);
        const payload: Record<string, unknown> = {
          model: modelId,
          max_tokens: 16_000,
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

        let inputTokens: number | null = null;
        let outputTokens: number | null = null;
        let truncated = false;
        let finished = false;

        await readSse(
          upstream,
          (event, eventName) => {
            if (eventName === "error" || event.type === "error") {
              const errObj = event.error as { message?: string } | undefined;
              throw new Error(errObj?.message || "Błąd strumienia Anthropic");
            }
            if (event.type === "message_start") {
              const msg = event.message as { usage?: { input_tokens?: number } } | undefined;
              if (typeof msg?.usage?.input_tokens === "number") {
                inputTokens = msg.usage.input_tokens;
              }
            }
            if (event.type === "content_block_delta") {
              const delta = event.delta as { type?: string; text?: string } | undefined;
              if (delta?.type === "text_delta" && delta.text) {
                sendSseEvent(res, { type: "delta", text: delta.text });
              }
            }
            if (event.type === "message_stop") finished = true;
            if (event.type === "message_delta") {
              const stop = (event.delta as { stop_reason?: string } | undefined)?.stop_reason;
              if (stop === "max_tokens") truncated = true;
              const usage = event.usage as { output_tokens?: number } | undefined;
              if (typeof usage?.output_tokens === "number") {
                outputTokens = usage.output_tokens;
              }
            }
          },
          abortController.signal
        );

        if (!finished) {
          sendSseEvent(res, { type: "error", status: 502, message: "Strumień Anthropic urwał się przed końcem." });
          return res.end();
        }

        const totalTokens =
          inputTokens !== null && outputTokens !== null
            ? inputTokens + outputTokens
            : outputTokens ?? inputTokens;

        sendSseEvent(res, {
          type: "done",
          tokens: totalTokens,
          inputTokens,
          outputTokens,
          truncated,
        });
        res.write("data: [DONE]\n\n");
        return res.end();
      }

      // OpenAI & OpenAI-compatible providers
      const isGemma = /\bgemma\b/i.test(modelId);
      const endpoint = OPENAI_COMPAT_ENDPOINTS[provider];
      const compatHistory = history.map(buildOpenAiCompatMessage);
      let messages: Array<{
        role: "system" | "user" | "assistant";
        content:
          | string
          | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>;
      }> = compatHistory;

      if (systemPrompt) {
        if (isGemma) {
          const prefix = `[Instrukcja systemowa]\n${systemPrompt}\n\n`;
          const firstUserIdx = compatHistory.findIndex((m) => m.role === "user");
          if (firstUserIdx >= 0) {
            const first = compatHistory[firstUserIdx];
            const updatedContent =
              typeof first.content === "string"
                ? `${prefix}${first.content}`.trim()
                : first.content.map((part, idx) =>
                    idx === 0 && part.type === "text"
                      ? { ...part, text: `${prefix}${part.text}`.trim() }
                      : part
                  );
            messages = compatHistory.map((m, idx) =>
              idx === firstUserIdx ? { ...m, content: updatedContent } : m
            );
          } else {
            messages = [{ role: "user", content: prefix.trim() }, ...compatHistory];
          }
        } else {
          messages = [{ role: "system" as const, content: systemPrompt }, ...compatHistory];
        }
      }

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (provider !== "ollama") {
        headers.Authorization = `Bearer ${effectiveKey}`;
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
      if (
        provider === "openai" ||
        provider === "groq" ||
        (provider === "openrouter" && !isGemma)
      ) {
        payload.stream_options = { include_usage: true };
      }

      const upstream = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: abortController.signal,
      });

      if (!upstream.ok) {
        const rawErr = await upstream.text().catch(() => "");
        sendSseEvent(res, {
          type: "error",
          status: upstream.status,
          message: formatProviderErrorMessage(rawErr, upstream.status),
        });
        return res.end();
      }

      let inputTokens: number | null = null;
      let outputTokens: number | null = null;
      let totalTokens: number | null = null;
      let truncated = false;
      let finished = false;

      await readSse(
        upstream,
        (event) => {
          const errObj = event.error as
            | { message?: string; code?: number; metadata?: { raw?: string; provider_name?: string } }
            | undefined;
          if (errObj) {
            const status = typeof errObj.code === "number" ? errObj.code : 429;
            const err = new Error(
              formatProviderErrorMessage(JSON.stringify({ error: errObj }), status)
            ) as Error & { status?: number };
            err.status = status;
            throw err;
          }
          const choices = event.choices as
            | Array<{ delta?: { content?: string }; finish_reason?: string | null }>
            | undefined;
          if (choices?.[0]?.finish_reason) finished = true;
          if (choices?.[0]?.finish_reason === "length") truncated = true;
          const delta = choices?.[0]?.delta?.content ?? "";
          if (delta) {
            sendSseEvent(res, { type: "delta", text: delta });
          }
          const usage =
            (event.usage as {
              prompt_tokens?: number;
              completion_tokens?: number;
              total_tokens?: number;
            } | undefined) ||
            (event.x_groq as {
              usage?: {
                prompt_tokens?: number;
                completion_tokens?: number;
                total_tokens?: number;
              };
            } | undefined)?.usage;

          if (usage) {
            if (typeof usage.prompt_tokens === "number") inputTokens = usage.prompt_tokens;
            if (typeof usage.completion_tokens === "number") {
              outputTokens = usage.completion_tokens;
            }
            if (typeof usage.total_tokens === "number") {
              totalTokens = usage.total_tokens;
            } else if (inputTokens !== null && outputTokens !== null) {
              totalTokens = inputTokens + outputTokens;
            }
          }
        },
        abortController.signal
      );

      if (!finished) {
        sendSseEvent(res, { type: "error", status: 502, message: "Strumień dostawcy urwał się przed końcem." });
        return res.end();
      }
      sendSseEvent(res, {
        type: "done",
        tokens: totalTokens,
        inputTokens,
        outputTokens,
        truncated,
      });
      res.write("data: [DONE]\n\n");
      return res.end();
    } catch (err) {
      if (abortController.signal.aborted) {
        return res.end();
      }
      const status = extractHttpStatus(err);
      const rawMessage = err instanceof Error ? err.message : "Nieznany błąd po stronie serwera";
      const message = formatProviderErrorMessage(rawMessage, status);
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
