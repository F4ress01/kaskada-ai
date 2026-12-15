import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  buildAnthropicMessages,
  buildGeminiContents,
  buildOpenAiMessages,
  NETWORK_ERROR_STATUS,
  streamDirect,
} from "../src/services/directProviders";
import { classifyProviderError, ProviderApiError } from "../src/services/errors";
import type { ApiHistoryItem } from "../src/types";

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

test("załączniki tekstowe trafiają do każdego formatu wiadomości", () => {
  assert.match(JSON.stringify(buildOpenAiMessages(fileHistory, "sys")), /SEKRET_PLIKU/);
  assert.match(JSON.stringify(buildAnthropicMessages(fileHistory)), /SEKRET_PLIKU/);
  assert.match(JSON.stringify(buildGeminiContents(fileHistory)), /SEKRET_PLIKU/);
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

test("Gemini: pomija myśli modelu i zgłasza ucięcie", async () => {
  let url = "";
  globalThis.fetch = (async (u: string) => {
    url = u;
    return sse(
      { candidates: [{ content: { parts: [{ text: "ukryte", thought: true }, { text: "Wynik" }] }, finishReason: "MAX_TOKENS" }], usageMetadata: { totalTokenCount: 9 } }
    );
  }) as typeof fetch;
  const { text, result } = await run("gemini");
  assert.match(url, /models\/m:streamGenerateContent\?alt=sse$/);
  assert.equal(text, "Wynik");
  assert.deepEqual([result.tokens, result.truncated], [9, true]);
});

test("Gemini: blokada filtrów bez treści to błąd", async () => {
  globalThis.fetch = (async () => sse({ promptFeedback: { blockReason: "SAFETY" } })) as typeof fetch;
  await assert.rejects(run("gemini"), /SAFETY/);
});

test("limit 429 od dostawcy zachowuje status i jest rozpoznany przez kaskadę", async () => {
  for (const provider of ["openai", "anthropic", "gemini", "groq"]) {
    globalThis.fetch = (async () => json({ error: { message: "Too many requests" } }, 429)) as typeof fetch;
    await assert.rejects(run(provider), (err: unknown) => {
      assert.ok(err instanceof ProviderApiError);
      assert.equal(err.status, 429);
      assert.equal(classifyProviderError(err), "temporary");
      return true;
    });
  }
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
