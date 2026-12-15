import assert from "node:assert/strict";
import { test } from "node:test";
import { createBackup, parseBackup, restoreBackup } from "../src/utils/backup";
import { collapseDiff, diffLines } from "../src/utils/diff";
import { mergeSavedModels, swapModels } from "../src/utils/models";
import { claimLocalData, clampAttachmentText, clearUserData } from "../src/utils/storage";
import { addUsage } from "../src/utils/usage";
import { model } from "./helpers";

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: new Proxy(
    {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    { ownKeys: () => [...store.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }
  ),
});

test("diff pokazuje dodane i usunięte linie", () => {
  const diff = diffLines("a\nb\nc", "a\nB\nc\nd");
  assert.deepEqual(diff.filter((l) => l.type !== "same"), [
    { type: "del", text: "b" }, { type: "add", text: "B" }, { type: "add", text: "d" },
  ]);
  const long = Array.from({ length: 30 }, (_, i) => `l${i}`).join("\n");
  assert.ok(collapseDiff(diffLines(long, `${long}\nx`)).some((l) => l.type === "gap"));
});

test("wycofane modele znikają, kolejność i własne modele zostają", () => {
  const ids = mergeSavedModels([model("moj", { custom: true }), model("o4-mini"), model("gpt-6-luna")]).map((m) => m.id);
  assert.deepEqual(ids.slice(0, 2), ["moj", "gpt-6-luna"]);
  assert.ok(!ids.includes("o4-mini") && ids.includes("claude-sonnet-5-5"));
  assert.deepEqual(swapModels([model("a"), model("b")], "a", "b").map((m) => m.id), ["b", "a"]);
});

test("dane innego konta są czyszczone, motyw zostaje", () => {
  store.set("cascade_ts_api_keys_v2", "x").set("kaskada_github_token", "y").set("cascade_theme_v1", "light");
  assert.equal(claimLocalData("u1"), false);
  assert.equal(claimLocalData("u1"), false);
  assert.equal(claimLocalData("u2"), true);
  assert.equal(store.has("cascade_ts_api_keys_v2"), false);
  assert.equal(store.has("kaskada_github_token"), false);
  assert.equal(store.get("cascade_theme_v1"), "light");
  clearUserData();
});

test("ucięty tekst mieści się w limicie i ma znacznik", () => {
  const out = clampAttachmentText("x".repeat(20_000), 16_000);
  assert.equal(out.length, 16_000);
  assert.match(out, /ucięty/);
});

test("licznik miesięczny sumuje koszty i odpowiedzi bez cennika", () => {
  const ledger = addUsage(addUsage({}, 0.5, 10, "2026-12"), null, 5, "2026-12");
  assert.deepEqual(ledger["2026-12"], { usd: 0.5, tokens: 15, responses: 2, unpriced: 1 });
});


function fakeStorage(init: Record<string, string>): Storage {
  const map = new Map(Object.entries(init));
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, v),
    ...Object.fromEntries(map),
  } as unknown as Storage;
}

test("kopia zapasowa domyślnie pomija klucze i token, a import odrzuca obce pliki", () => {
  const st = fakeStorage({
    cascade_ts_threads_v1: "[1]",
    cascade_ts_api_keys_v2: "{\"openai\":\"sk\"}",
    kaskada_github_token: "ghp",
    cascade_data_owner_v1: "uid",
    inny_klucz: "x",
  });
  const safe = createBackup(st, false);
  assert.deepEqual(Object.keys(safe.data), ["cascade_ts_threads_v1"]);
  const full = createBackup(st, true);
  assert.deepEqual(Object.keys(full.data).sort(), ["cascade_ts_api_keys_v2", "cascade_ts_threads_v1", "kaskada_github_token"]);

  const target = fakeStorage({});
  const parsed = parseBackup(JSON.stringify({ ...full, data: { ...full.data, evil_key: "1", cascade_data_owner_v1: "hack" } }));
  assert.equal(restoreBackup(target, parsed), 3);
  assert.equal(target.getItem("evil_key"), null);
  assert.equal(target.getItem("cascade_data_owner_v1"), null);
  assert.throws(() => parseBackup("{\"a\":1}"), /kopii zapasowej/);
  assert.throws(() => parseBackup("nie json"), /JSON/);
});

import { calculateMessageCostUsd } from "../src/utils/cost";
import { DEFAULT_MODELS } from "../src/data/models";
import { buildOpenAiMessages, IMAGE_SKIPPED_NOTE } from "../src/services/directProviders";

test("koszt Claude Haiku 5.5 uwzględnia wyższą stawkę dla promptu powyżej 100 tys. tokenów", () => {
  const haiku = DEFAULT_MODELS.find((m) => m.id === "claude-haiku-5-5")!;
  const meta = (inputTokens: number) => ({ modelName: "h", provider: "anthropic" as const, tokens: null, inputTokens, outputTokens: 1_000_000, ms: 0 });
  assert.equal(calculateMessageCostUsd(meta(1_000_000 / 10), haiku)!.toFixed(4), (0.01 + 0.5).toFixed(4));
  assert.equal(calculateMessageCostUsd(meta(100_001), haiku)!.toFixed(4), ((100_001 / 1e6) * 0.5 + 2.5).toFixed(4));
});

test("każdy płatny model domyślny ma cennik, a modele tekstowe są oznaczone", () => {
  for (const m of DEFAULT_MODELS.filter((m) => ["openai", "anthropic", "gemini"].includes(m.provider))) {
    assert.equal(typeof m.inputPer1MUsd, "number", m.id);
    assert.equal(typeof m.outputPer1MUsd, "number", m.id);
  }
  assert.equal(DEFAULT_MODELS.find((m) => m.id === "openai/gpt-oss-120b")?.vision, false);
});

test("model bez wizji dostaje adnotację zamiast obrazu", () => {
  const history = [{ role: "user" as const, content: "co to?", attachments: [{ id: "i", kind: "image" as const, name: "a.png", mimeType: "image/png", size: 1, dataUrl: "data:image/png;base64,AAAA" }] }];
  assert.match(JSON.stringify(buildOpenAiMessages(history, "", true)), /image_url/);
  const text = JSON.stringify(buildOpenAiMessages(history, "", false));
  assert.doesNotMatch(text, /image_url/);
  assert.ok(text.includes(IMAGE_SKIPPED_NOTE.slice(0, 20)));
});

import { applyUiVersion, readUiVersion } from "../src/utils/uiVersion";

test("wygląd: domyślnie nowy, klasyczny tylko po jawnym wyborze, błąd storage nie psuje startu", () => {
  assert.equal(readUiVersion(null), "new");
  assert.equal(readUiVersion({ getItem: () => null }), "new");
  assert.equal(readUiVersion({ getItem: () => "classic" }), "classic");
  assert.equal(readUiVersion({ getItem: () => { throw new Error("blocked"); } }), "new");
  const root = { dataset: {} } as unknown as HTMLElement;
  applyUiVersion("classic", root);
  assert.equal(root.dataset.ui, "classic");
});

import { modelAccess } from "../src/ui3/pricing";

test("oznaczenie płatnych modeli: cennik, dostawca i modele darmowe", () => {
  const m = (o: object) => ({ provider: "groq" as const, isFree: undefined, inputPer1MUsd: null, outputPer1MUsd: null, ...o });
  assert.equal(modelAccess(m({ provider: "openai" })), "paid");
  assert.equal(modelAccess(m({ provider: "anthropic" })), "paid");
  assert.equal(modelAccess(m({ provider: "gemini", inputPer1MUsd: 1.5, outputPer1MUsd: 7.5 })), "paid");
  assert.equal(modelAccess(m({ provider: "openrouter", inputPer1MUsd: 0, outputPer1MUsd: 0 })), "free");
  assert.equal(modelAccess(m({ provider: "openrouter", isFree: true })), "free");
  assert.equal(modelAccess(m({ provider: "ollama" })), "free");
  assert.equal(modelAccess(m({ provider: "groq" })), "unknown");
  for (const d of DEFAULT_MODELS.filter((x) => ["openai", "anthropic"].includes(x.provider))) assert.equal(modelAccess(d), "paid", d.id);

  const expectedFreeIds = [
    "gemini-4-hydrogen",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3.5-flash",
    "openai/gpt-oss-120b",
    "qwen/qwen3.8-27b",
  ];
  for (const id of expectedFreeIds) {
    const found = DEFAULT_MODELS.find((d) => d.id === id);
    assert.ok(found, id);
    assert.equal(modelAccess(found), "free", id);
  }
  const neon = DEFAULT_MODELS.find((d) => d.id === "gemini-4-neon");
  assert.ok(neon);
  assert.equal(modelAccess(neon), "paid");

  const upgraded = mergeSavedModels([
    model("gemini-4-hydrogen", { provider: "gemini", family: "Gemini", isFree: false, inputPer1MUsd: 0.25, outputPer1MUsd: 1 }),
    model("gemini-3.5-flash-lite", { provider: "gemini", family: "Gemini", custom: true }),
  ]);
  const upgradedHydrogen = upgraded.find((d) => d.id === "gemini-4-hydrogen")!;
  const upgradedLite = upgraded.find((d) => d.id === "gemini-3.5-flash-lite")!;
  assert.equal(upgradedHydrogen.isFree, true);
  assert.equal(upgradedHydrogen.inputPer1MUsd, 0);
  assert.equal(upgradedLite.name, "Gemini 3.5 Flash-Lite");
  assert.equal(modelAccess(upgradedLite), "free");
});
