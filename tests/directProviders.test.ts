import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  buildAnthropicMessages,
  buildOpenAiMessages,
  NETWORK_ERROR_STATUS,
  streamDirect,
} from "../src/services/directProviders";
import { classifyProviderError, formatProviderErrorMessage, ProviderApiError } from "../src/services/errors";
import { fetchAvailableModels, probeProviderAvailability, streamFromModel } from "../src/services/providers";
import type { ApiHistoryItem } from "../src/types";
import { emptyKeys, model } from "./helpers";

if (typeof (globalThis as { window?: unknown }).window === "undefined") {
  Object.assign(globalThis, { window: { location: { hostname: "localhost" }, setInterval, clearInterval } });
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const sse = (...events: unknown[]) =>
  new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n", {
    headers: { "content-type": "text/event-stream" },
  });
const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const fileHistory: ApiHistoryItem[] = [
  {
    role: "user",
    content: "przeanalizuj",
    attachments: [{ id: "1", kind: "text", name: "a.ts", mimeType: "text/plain", size: 3, textContent: "SEKRET_PLIKU" }],
  },
];

async function run(provider: string, apiKey = "k") {
  const parts: string[] = [];
  const result = await streamDirect({
    provider,
    modelId: "m",
    history: fileHistory,
    systemPrompt: "sys",
    apiKey,
    onDelta: (t) => parts.push(t),
  });
  return { text: parts.join(""), result };
}

test("załączniki tekstowe trafiają do formatu wiadomości OpenAI i Anthropic", () => {
  assert.match(JSON.stringify(buildOpenAiMessages(fileHistory, "sys")), /SEKRET_PLIKU/);
  assert.match(JSON.stringify(buildAnthropicMessages(fileHistory)), /SEKRET_PLIKU/);
});

test("Anthropic scala sąsiednie role i zaczyna od użytkownika", () => {
  const msgs = buildAnthropicMessages([
    { role: "assistant", content: "a" },
    { role: "user", content: "b" },
    { role: "user", content: "c" },
  ]);
  assert.deepEqual(msgs.map((m) => m.role), ["user", "assistant", "user"]);
  assert.equal(msgs[2].content.length, 2);
});

test("OpenAI: strumień, tokeny i kończący finish_reason", async () => {
  let url = "";
  let auth = "";
  globalThis.fetch = (async (u: string, init: RequestInit) => {
    url = u;
    auth = (init.headers as Record<string, string>).Authorization;
    return sse(
      { choices: [{ delta: { content: "Cześć" } }] },
      { choices: [{ delta: {}, finish_reason: "length" }] },
      { choices: [], usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } }
    );
  }) as typeof fetch;
  const { text, result } = await run("openai");
  assert.equal(url, "https://api.openai.com/v1/chat/completions");
  assert.equal(auth, "Bearer k");
  assert.equal(text, "Cześć");
  assert.deepEqual([result.tokens, result.truncated], [5, true]);
});

test("Anthropic: nagłówek dostępu z przeglądarki i zliczanie tokenów", async () => {
  let headers: Record<string, string> = {};
  globalThis.fetch = (async (_u: string, init: RequestInit) => {
    headers = init.headers as Record<string, string>;
    return sse(
      { type: "message_start", message: { usage: { input_tokens: 4 } } },
      { type: "content_block_delta", delta: { type: "text_delta", text: "Hej" } },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } },
      { type: "message_stop" }
    );
  }) as typeof fetch;
  const { text, result } = await run("anthropic");
  assert.equal(headers["anthropic-dangerous-direct-browser-access"], "true");
  assert.equal(headers["x-api-key"], "k");
  assert.equal(text, "Hej");
  assert.equal(result.tokens, 5);
});

test("Gemini: streamDirect odrzuca wywołania w przeglądarce, a streamFromModel kieruje je na /api/chat/stream", async () => {
  let calledDirect = false;
  globalThis.fetch = (async () => {
    calledDirect = true;
    return sse();
  }) as typeof fetch;
  await assert.rejects(run("gemini"), /serwer/i);
  assert.equal(calledDirect, false);

  let calledUrl = "";
  let sentHeaders: Record<string, string> = {};
  globalThis.fetch = (async (u: string, init: RequestInit) => {
    calledUrl = u;
    sentHeaders = init.headers as Record<string, string>;
    return new Response(
      [
        `data: ${JSON.stringify({ type: "delta", text: "Wynik" })}\n\n`,
        `data: ${JSON.stringify({ type: "done", tokens: 9, inputTokens: 4, outputTokens: 5, truncated: true })}\n\n`,
        "data: [DONE]\n\n",
      ].join(""),
      { headers: { "content-type": "text/event-stream" } }
    );
  }) as typeof fetch;

  const chunks: string[] = [];
  const res = await streamFromModel({
    model: model("gemini-2.5-flash", { provider: "gemini" }),
    history: fileHistory,
    systemPrompt: "sys",
    keys: emptyKeys,
    onChunk: (partial) => chunks.push(partial),
  });
  assert.equal(calledUrl, "/api/chat/stream");
  assert.equal(sentHeaders["x-provider-key"], undefined);
  assert.match(res.reply, /^Wynik/);
  assert.match(res.reply, /ucięta/);
  assert.equal(res.tokens, 9);
  assert.ok(chunks.length >= 1);
});

test("Gemini: pobieranie listy modeli idzie przez /api/models/fetch bez klucza klienta", async () => {
  let calledUrl = "";
  globalThis.fetch = (async (u: string) => {
    calledUrl = u;
    return json({ models: ["gemini-2.5-flash", "gemini-2.5-pro"] }, 200);
  }) as typeof fetch;
  const list = await fetchAvailableModels("gemini", "");
  assert.equal(calledUrl, "/api/models/fetch");
  assert.deepEqual(list, ["gemini-2.5-flash", "gemini-2.5-pro"]);
});

test("limit 429 od dostawcy zachowuje status i jest rozpoznany przez kaskadę", async () => {
  for (const provider of ["openai", "anthropic", "groq"]) {
    globalThis.fetch = (async () => json({ error: { message: "Too many requests" } }, 429)) as typeof fetch;
    await assert.rejects(run(provider), (err: unknown) => {
      assert.ok(err instanceof ProviderApiError);
      assert.equal(err.status, 429);
      assert.equal(classifyProviderError(err), "temporary");
      return true;
    });
  }

  globalThis.fetch = (async () => json({ error: "Too many requests" }, 429)) as typeof fetch;
  await assert.rejects(
    streamFromModel({
      model: model("gemini-2.5-flash", { provider: "gemini" }),
      history: fileHistory,
      systemPrompt: "",
      keys: emptyKeys,
      onChunk: () => {},
    }),
    (err: unknown) => {
      assert.ok(err instanceof ProviderApiError);
      assert.equal(err.status, 429);
      assert.equal(classifyProviderError(err), "temporary");
      return true;
    }
  );
});

test("brak sieci/CORS daje status 0 i chwilową blokadę, a Ollama podpowiada OLLAMA_ORIGINS", async () => {
  globalThis.fetch = (async () => {
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;
  for (const provider of ["nvidia", "ollama"]) {
    await assert.rejects(run(provider), (err: unknown) => {
      assert.ok(err instanceof ProviderApiError);
      assert.equal(err.status, NETWORK_ERROR_STATUS);
      assert.equal(classifyProviderError(err), "temporary");
      if (provider === "ollama") assert.match(err.message, /OLLAMA_ORIGINS/);
      return true;
    });
  }
});

test("strumień urwany bez końca jest błędem, a pusty klucz nie wysyła zapytania", async () => {
  globalThis.fetch = (async () => sse({ choices: [{ delta: { content: "pół" } }] })) as typeof fetch;
  await assert.rejects(run("openai"), (err: unknown) => err instanceof ProviderApiError && err.status === 502);
  let called = false;
  globalThis.fetch = (async () => {
    called = true;
    return sse();
  }) as typeof fetch;
  await assert.rejects(run("openai", " "), /Brak klucza/);
  assert.equal(called, false);
});

test("Ollama działa bez klucza", async () => {
  let url = "";
  globalThis.fetch = (async (u: string) => {
    url = u;
    return sse({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] });
  }) as typeof fetch;
  const { text } = await run("ollama", "");
  assert.equal(url, "http://localhost:11434/v1/chat/completions");
  assert.equal(text, "ok");
});

test("formatProviderErrorMessage skraca długie błędy JSON Gemini i wyciąga szczegóły OpenRouter", () => {
  const longGeminiDump = `got status: 429 Too Many Requests. ${JSON.stringify({
    error: {
      code: 429,
      message:
        "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits.\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0\nPlease retry in 42.1s.",
      status: "RESOURCE_EXHAUSTED",
      details: [{ "@type": "type.googleapis.com/google.rpc.Help", links: [{ url: "https://ai.google.dev" }] }],
    },
  })}`;
  const condensed = formatProviderErrorMessage(longGeminiDump, 429);
  assert.ok(condensed.length <= 120, condensed);
  assert.equal(classifyProviderError(new ProviderApiError(condensed, 429)), "unavailable");

  const openRouterMeta = JSON.stringify({
    error: {
      message: "Provider returned error",
      metadata: {
        provider_name: "Google AI Studio",
        raw: JSON.stringify({ error: { message: "Developer instruction is not enabled for models/gemma-4-31b-it" } }),
      },
    },
  });
  const parsedOr = formatProviderErrorMessage(openRouterMeta, 400);
  assert.match(parsedOr, /Google AI Studio: Developer instruction/);

  const genericOr = formatProviderErrorMessage(JSON.stringify({ error: { message: "Provider returned error" } }), 400);
  assert.equal(classifyProviderError(new ProviderApiError(genericOr, 400)), "temporary");
});

test("Gemma na OpenRouter scala instrukcję systemową do wiadomości user i pomija stream_options", async () => {
  const merged = buildOpenAiMessages(fileHistory, "Bądź zwięzły", true, true);
  assert.equal(merged.some((m) => m.role === "system"), false);
  assert.match(JSON.stringify(merged[0]), /Bądź zwięzły/);

  let sentBody: Record<string, unknown> = {};
  globalThis.fetch = (async (_u: string, init: RequestInit) => {
    sentBody = JSON.parse(String(init.body)) as Record<string, unknown>;
    return sse({ choices: [{ delta: { content: "OK" }, finish_reason: "stop" }] });
  }) as typeof fetch;

  await streamDirect({
    provider: "openrouter",
    modelId: "google/gemma-4-31b-it:free",
    history: fileHistory,
    systemPrompt: "Bądź zwięzły",
    apiKey: "or-key",
    onDelta: () => {},
  });
  assert.equal("stream_options" in sentBody, false);
  const sentMessages = sentBody.messages as Array<{ role: string }>;
  assert.equal(sentMessages.some((m) => m.role === "system"), false);
});

test("probeProviderAvailability oznacza niedziałającego DeepSeek (NVIDIA) i Ollamę (qwen3)", async () => {
  const testModels = [
    model("deepseek-ai/deepseek-v4.1-flash", { provider: "nvidia" }),
    model("qwen3", { provider: "ollama" }),
  ];

  globalThis.fetch = (async (u: string) => {
    if (u === "/api/providers/nvidia-models") {
      return json({ ok: true, models: ["meta/llama-3.1-8b-instruct"] }, 200);
    }
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;

  const issues = await probeProviderAvailability(testModels, true);
  assert.match(issues["deepseek-ai/deepseek-v4.1-flash"] || "", /NVIDIA NIM/);
  assert.match(issues["qwen3"] || "", /Ollam/);

  globalThis.fetch = (async (u: string) => {
    if (u === "/api/providers/nvidia-models") {
      return json({ ok: true, models: ["deepseek-ai/deepseek-v4.1-flash"] }, 200);
    }
    if (u.includes("11434/api/tags")) {
      return json({ models: [{ name: "qwen3:latest" }] }, 200);
    }
    throw new Error(`unexpected ${u}`);
  }) as typeof fetch;

  const cleared = await probeProviderAvailability(testModels, true);
  assert.deepEqual(cleared, {});
});
