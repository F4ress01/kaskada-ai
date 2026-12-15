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
