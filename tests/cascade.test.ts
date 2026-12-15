import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { isModelReady, runCascade } from "../src/services/cascade";
import { classifyProviderError, ProviderApiError } from "../src/services/errors";
import type { ApiKeys, ModelConfig } from "../src/types";
import { emptyKeys, model } from "./helpers";

Object.assign(globalThis, { window: { location: { hostname: "localhost" }, setInterval, clearInterval } });

const sse = (...events: object[]) =>
  new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });

let replies: Response[] = [];
beforeEach(() => {
  globalThis.fetch = (async () => replies.shift()!) as typeof fetch;
});

async function run(list: ModelConfig[]) {
  const log = { started: [] as string[], reply: "", error: "", list };
  const keys: ApiKeys = { ...emptyKeys, openai: "sk-test-123" };
  await runCascade({
    list, keys, switchMode: "cascade", selectedModelId: null,
    history: [{ role: "user", content: "hej" }], systemPrompt: "", signal: new AbortController().signal,
    onModelStart: (m) => log.started.push(m.id),
    onChunk: () => {},
    onSuccess: (r) => (log.reply = r.reply),
    onSwitch: () => {},
    onError: (e) => (log.error = e),
    onAborted: () => {},
    onModelsMutated: (l) => (log.list = l),
  });
  return log;
}

test("błąd 429 w strumieniu przełącza na kolejny model", async () => {
  replies = [
    new Response(JSON.stringify({ error: { message: "rate limit" } }), { status: 429, headers: { "content-type": "application/json" } }),
    sse({ choices: [{ delta: { content: "działa" }, finish_reason: "stop" }] }),
  ];
  const log = await run([model("a"), model("b")]);
  assert.deepEqual(log.started, ["a", "b"]);
  assert.equal(log.reply, "działa");
  assert.ok(log.list[0].exhausted && log.list[0].retryAt);
});

test("urwany strumień nie jest sukcesem", async () => {
  replies = [sse()];
  const log = await run([model("a")]);
  assert.equal(log.reply, "");
  assert.ok(log.error || log.list[0].exhausted);
});

test("ucięta odpowiedź dostaje ostrzeżenie", async () => {
  replies = [sse({ choices: [{ delta: { content: "pół" }, finish_reason: "length" }] })];
  assert.match((await run([model("a")])).reply, /ucięta/);
});

test("zwykłe błędy nie blokują modelu", () => {
  for (const message of ["Failed to generate content", "Invalid API key", "context length exceeded limit of tokens"]) {
    assert.equal(classifyProviderError(new ProviderApiError(message, 400)), null, message);
  }
  assert.equal(classifyProviderError(new ProviderApiError("You exceeded your current quota", 429)), "unavailable");
  assert.equal(classifyProviderError(new ProviderApiError("Overloaded", 529)), "temporary");
});

test("chwilowa blokada wygasa sama", () => {
  const keys = { ...emptyKeys, openai: "sk-test-123" };
  assert.equal(isModelReady(model("a", { exhausted: true, retryAt: Date.now() - 1 }), keys), true);
  assert.equal(isModelReady(model("a", { exhausted: true, retryAt: Date.now() + 60_000 }), keys), false);
  assert.equal(isModelReady(model("a", { exhausted: true }), keys), false);
  const geminiModel = model("g", { provider: "gemini" });
  assert.equal(isModelReady(geminiModel, emptyKeys, false), false);
  assert.equal(isModelReady(geminiModel, emptyKeys, true), true);
});

test("Stop przed odpowiedzią kończy się przerwaniem, a nie błędem ani blokadą modelu", async () => {
  const controller = new AbortController();
  globalThis.fetch = (async (_u: string, init: RequestInit) =>
    new Promise<Response>((_, reject) => {
      init.signal?.addEventListener("abort", () => reject(new DOMException("Przerwano", "AbortError")));
    })) as typeof fetch;
  const log = { aborted: false, error: "", list: [model("a")] };
  const pending = runCascade({
    list: log.list, keys: { ...emptyKeys, openai: "sk-test-123" }, switchMode: "cascade", selectedModelId: null,
    history: [{ role: "user", content: "hej" }], systemPrompt: "", signal: controller.signal,
    onModelStart: () => {}, onChunk: () => {}, onSuccess: () => {}, onSwitch: () => {},
    onError: (e) => (log.error = e), onAborted: () => (log.aborted = true), onModelsMutated: (l) => (log.list = l),
  });
  controller.abort();
  await pending;
  assert.equal(log.aborted, true);
  assert.equal(log.error, "");
  assert.equal(log.list[0].exhausted, false);
});
