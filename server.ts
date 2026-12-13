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
        textContent: record.textContent.slice(0, 40_000),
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
  app.use(express.json({ limit: "16mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.post("/api/models/fetch", async (req: Request, res: Response) => {
    const { provider, apiKey } = (req.body || {}) as { provider?: string; apiKey?: string };
    const key = typeof apiKey === "string" ? apiKey.trim() : "";
    if (!provider || !key) {
      return res.status(400).json({ error: "Brak dostawcy lub klucza API." });
    }

    try {
      if (provider === "openai") {
        const upstream = await fetch("https://api.openai.com/v1/models", {
          headers: { Authorization: `Bearer ${key}` },
        });
        if (!upstream.ok) {
          return res.status(upstream.status).json({ error: "Nie udało się pobrać modeli z OpenAI (sprawdź klucz)." });
        }
        const json = (await upstream.json()) as { data?: Array<{ id: string }> };
        const list = (json.data ?? [])
          .map((m) => m.id)
          .filter((id) => id.includes("gpt") || id.includes("o1") || id.includes("o3") || id.includes("o4"))
          .sort();
        return res.json({ models: list.length > 0 ? list : (json.data ?? []).map((m) => m.id).slice(0, 40) });
      }

      if (provider === "anthropic") {
        // Anthropic doesn't have a public models list endpoint, return standard recommended set
        return res.json({
          models: [
            "claude-3-7-sonnet-latest",
            "claude-3-5-sonnet-latest",
            "claude-3-5-haiku-latest",
            "claude-3-opus-latest",
          ],
        });
      }

      if (provider === "openrouter") {
        const upstream = await fetch("https://openrouter.ai/api/v1/models", {
          headers: { Authorization: `Bearer ${key}` },
        });
        if (!upstream.ok) {
          return res.status(upstream.status).json({ error: "Nie udało się pobrać modeli z OpenRouter." });
        }
        const json = (await upstream.json()) as { data?: Array<{ id: string; name?: string }> };
        const list = (json.data ?? []).map((m) => m.id).slice(0, 80);
        return res.json({ models: list });
      }

      if (provider === "groq") {
        const upstream = await fetch("https://api.groq.com/openai/v1/models", {
          headers: { Authorization: `Bearer ${key}` },
        });
        if (!upstream.ok) {
          return res.status(upstream.status).json({ error: "Nie udało się pobrać modeli z Groq." });
        }
        const json = (await upstream.json()) as { data?: Array<{ id: string }> };
        const list = (json.data ?? []).map((m) => m.id);
        return res.json({ models: list });
      }

      if (provider === "nvidia") {
        return res.json({
          models: [
            "deepseek-ai/deepseek-v4.1-flash",
            "meta/llama-3.3-70b-instruct",
            "mistralai/mixtral-8x22b-instruct-v0.1",
          ],
        });
      }

      if (provider === "mistral") {
        return res.json({
          models: ["mistral-large-latest", "mistral-small-latest", "codestral-latest"],
        });
      }

      if (provider === "gemini") {
        return res.json({
          models: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-3.5-flash-lite"],
        });
      }

      return res.json({ models: [] });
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

    if (provider !== "ollama" && !userApiKey) {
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
          apiKey: userApiKey,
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

        for await (const chunk of stream) {
          if (abortController.signal.aborted) break;
          const text = chunk.text ?? "";
          if (text) {
            emittedChars += text.length;
            sendSseEvent(res, { type: "delta", text });
          }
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
        });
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

        let inputTokens: number | null = null;
        let outputTokens: number | null = null;

        await readUpstreamSse(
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
            if (event.type === "message_delta") {
              const usage = event.usage as { output_tokens?: number } | undefined;
              if (typeof usage?.output_tokens === "number") {
                outputTokens = usage.output_tokens;
              }
            }
          },
          abortController.signal
        );

        const totalTokens =
          inputTokens !== null && outputTokens !== null
            ? inputTokens + outputTokens
            : outputTokens ?? inputTokens;

        sendSseEvent(res, {
          type: "done",
          tokens: totalTokens,
          inputTokens,
          outputTokens,
        });
        res.write("data: [DONE]\n\n");
        return res.end();
      }

      // OpenAI & OpenAI-compatible providers
      const endpoint = OPENAI_COMPAT_ENDPOINTS[provider];
      const compatHistory = history.map(buildOpenAiCompatMessage);
      const messages = systemPrompt
        ? [{ role: "system" as const, content: systemPrompt }, ...compatHistory]
        : compatHistory;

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
      if (provider === "openai" || provider === "groq" || provider === "openrouter") {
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

      let inputTokens: number | null = null;
      let outputTokens: number | null = null;
      let totalTokens: number | null = null;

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

      sendSseEvent(res, {
        type: "done",
        tokens: totalTokens,
        inputTokens,
        outputTokens,
      });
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
