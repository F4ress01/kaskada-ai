import assert from "node:assert/strict";
import { test } from "node:test";

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  },
});

import { buildPrText, countChanges, dedupeWrites } from "../src/components/TaskReviewCard";
import { composeSystemPrompt } from "../src/utils/context";
import { buildShareHtml, markdownToHtml } from "../src/utils/exportHtml";
import { addMemory, loadMemory, memoryPrompt, removeMemory } from "../src/utils/memory";
import { getProject, saveProject } from "../src/utils/projects";
import { appendUsageLog, loadUsageLog, summarizeLog } from "../src/utils/usage";
import { cycleVariant, loadOthers, pushVariant } from "../src/utils/versions";
import { formatSources } from "../src/utils/webSearch";
import { plainTextForSpeech } from "../src/utils/speech";

const w = (path: string, content: string, message?: string) => ({
  id: path,
  rawJson: path + content,
  payload: { action: "edit_file" as const, repo: "o/r", path, content, message },
});

test("karta zadania: liczy zmiany, łączy duplikaty plików (ostatnia wersja wygrywa) i buduje opis PR", () => {
  assert.deepEqual(countChanges("a\nb", "a\nB\nc"), { added: 2, removed: 1 });
  const items = dedupeWrites([w("a.js", "1", "pierwsza"), w("b.js", "2", "druga"), w("a.js", "3", "trzecia")]);
  assert.equal(items.length, 2);
  assert.equal(items.find((i) => i.payload.path === "a.js")?.payload.content, "3");
  const pr = buildPrText(items);
  assert.equal(pr.title, "trzecia"); // dedupe zachowuje kolejność wstawienia pierwszego klucza, ale wartość z ostatniej wersji
  assert.match(pr.body, /`a\.js`/);
  assert.match(pr.body, /`b\.js`/);
});

test("warianty odpowiedzi: przełączanie w obie strony nie gubi żadnej wersji", () => {
  pushVariant("m1", { content: "stara" });
  pushVariant("m1", { content: "starsza" });
  pushVariant("m1", { content: "stara" }); // duplikat pomijany
  assert.equal(loadOthers("m1").length, 2);
  const next = cycleVariant("m1", { content: "aktualna" }, 1);
  assert.equal(next?.content, "stara");
  const back = cycleVariant("m1", { content: "stara" }, -1);
  assert.equal(back?.content, "aktualna");
  assert.deepEqual(loadOthers("m1").map((v) => v.content).sort(), ["starsza", "stara"].sort());
  assert.equal(cycleVariant("brak", { content: "x" }, 1), null);
});

test("pamięć i projekty trafiają do instrukcji systemowej", () => {
  addMemory("Piszę w TypeScript");
  addMemory("piszę w typescript"); // bez duplikatów
  assert.equal(loadMemory().length, 1);
  saveProject("g1", { instructions: "Odpowiadaj krótko", repo: "o/r" });
  assert.equal(getProject("g1").repo, "o/r");
  const prompt = composeSystemPrompt("Bazowa", "g1");
  assert.match(prompt, /Bazowa/);
  assert.match(prompt, /\[INSTRUKCJA PROJEKTU\]\nOdpowiadaj krótko/);
  assert.match(prompt, /- Piszę w TypeScript/);
  assert.equal(composeSystemPrompt("Bazowa", "brak").includes("INSTRUKCJA PROJEKTU"), false);
  removeMemory(loadMemory()[0].id);
  assert.equal(memoryPrompt(), "");
  saveProject("g1", { instructions: "", repo: "" });
  assert.deepEqual(getProject("g1"), { instructions: "", repo: "" });
});

test("koszty: zestawienie według modeli od wskazanego momentu", () => {
  const now = Date.now();
  appendUsageLog({ at: now - 10 * 86_400_000, model: "Stary", usd: 5, tokens: 100 });
  appendUsageLog({ at: now, model: "A", usd: 0.5, tokens: 1000 });
  appendUsageLog({ at: now, model: "A", usd: 0.25, tokens: 500 });
  appendUsageLog({ at: now, model: "B", usd: null, tokens: 10 });
  const s = summarizeLog(loadUsageLog(), now - 1000);
  assert.equal(s.responses, 3);
  assert.equal(s.rows[0].model, "A");
  assert.equal(s.rows[0].usd, 0.75);
  assert.equal(s.rows.find((r) => r.model === "B")?.unpriced, 1);
  assert.ok(!s.rows.some((r) => r.model === "Stary"));
});

test("eksport HTML: ucieka znaczniki i nie wpuszcza niebezpiecznych linków", () => {
  const html = markdownToHtml("# Tytuł\n\n<script>alert(1)</script> **tak** [x](javascript:alert(1)) [ok](https://a.pl)\n\n```js\nif (a < b) {}\n```");
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes('href="javascript'));
  assert.match(html, /href="https:\/\/a\.pl"/);
  assert.match(html, /if \(a &lt; b\)/);
  const page = buildShareHtml("Moja <rozmowa>", [
    { id: "1", kind: "user", content: "Cześć" },
    { id: "2", kind: "assistant", content: "Hej", meta: { modelName: "GPT", provider: "openai", tokens: 1, inputTokens: 1, outputTokens: 0, ms: 1 } },
  ]);
  assert.match(page, /<title>Moja &lt;rozmowa&gt;<\/title>/);
  assert.match(page, /GPT/);
});

test("źródła wyszukiwania: tylko http(s), bez duplikatów, maksymalnie 8", () => {
  const text = formatSources([
    { title: "A", url: "https://a.pl" },
    { title: "A2", url: "https://a.pl" },
    { title: "zły", url: "javascript:alert(1)" },
    ...Array.from({ length: 12 }, (_, i) => ({ title: `T${i}`, url: `https://x.pl/${i}` })),
  ]);
  assert.equal((text.match(/^- \[/gm) ?? []).length, 8);
  assert.ok(!text.includes("javascript"));
  assert.equal(formatSources([]), "");
});

test("czytanie na głos pomija kod i znaczniki Markdown", () => {
  const t = plainTextForSpeech("## Tytuł\n\nTo jest **ważne** `x`.\n\n```js\nconsole.log(1)\n```\n\n- punkt");
  assert.ok(!t.includes("console.log"));
  assert.ok(!t.includes("**"));
  assert.match(t, /ważne/);
});

import { parsePullRequestRef } from "../src/services/githubService";
import { buildSearchContext } from "../src/utils/webSearch";

test("PR: rozpoznaje adres i skrót, odrzuca śmieci", () => {
  assert.deepEqual(parsePullRequestRef("https://github.com/F4ress01/kaskada-ai/pull/11"), { owner: "F4ress01", repo: "kaskada-ai", number: 11 });
  assert.deepEqual(parsePullRequestRef("o/r#7"), { owner: "o", repo: "r", number: 7 });
  assert.equal(parsePullRequestRef("https://example.com/pull/1"), null);
  assert.equal(parsePullRequestRef(""), null);
});

test("kontekst wyszukiwania: pusty bez wyników, z numeracją i adresami przy wynikach", () => {
  assert.equal(buildSearchContext([]), "");
  const c = buildSearchContext([{ title: "Kot", url: "https://pl.wikipedia.org/wiki/Kot", extract: "Kot domowy to..." }]);
  assert.match(c, /1\. Kot \(https:\/\/pl\.wikipedia\.org\/wiki\/Kot\)/);
});

import { extractCodeBlocks } from "../src/utils/agent";
test("extractCodeBlocks wyciąga bloki kodu z językiem", () => {
  const b = extractCodeBlocks("a\n```ts\nconst x=1\n```\ntext\n```js\ntest('a',()=>{})\n```");
  assert.equal(b.length, 2);
  assert.equal(b[0].lang, "ts");
  assert.equal(b[1].code, "test('a',()=>{})");
});

import { emptyExtras, mergeExtras } from "../src/utils/extras";
test("mergeExtras scala pamięć po id i respektuje usunięcia", () => {
  const a = { ...emptyExtras(), memory: [{ id: "1", text: "a", at: 10 }, { id: "2", text: "b", at: 10 }] };
  const b = { ...emptyExtras(), memory: [{ id: "3", text: "c", at: 20 }], tomb: { "m:2": 15 } };
  const m = mergeExtras(a, b, 100);
  assert.deepEqual(m.memory.map((x) => x.id), ["1", "3"]);
});
test("mergeExtras: nowszy projekt wygrywa, wariant bez duplikatów", () => {
  const a = { ...emptyExtras(), projects: { g: { instructions: "stare", repo: "", at: 1 } }, variants: { m: [{ content: "x" }] } };
  const b = { ...emptyExtras(), projects: { g: { instructions: "nowe", repo: "", at: 2 } }, variants: { m: [{ content: "x" }, { content: "y" }] } };
  const m = mergeExtras(a, b, 100);
  assert.equal(m.projects.g.instructions, "nowe");
  assert.equal(m.variants.m.length, 2);
});

import { parseDuckDuckGo } from "../src/utils/webSearch";
test("parseDuckDuckGo czyta streszczenie i powiązane tematy", () => {
  const r = parseDuckDuckGo({ AbstractText: "Opis", AbstractURL: "https://a", Heading: "A", RelatedTopics: [{ Text: "B - coś", FirstURL: "https://b" }, { Topics: [{ Text: "C - coś", FirstURL: "https://c" }] }] }, 5);
  assert.deepEqual(r.map((x) => x.url), ["https://a", "https://b", "https://c"]);
  assert.deepEqual(parseDuckDuckGo(null), []);
});

import { orderWithBranches } from "../src/utils/branches";
test("orderWithBranches ustawia gałęzie pod rodzicem i nie gubi rozmów przy cyklu", () => {
  const t = (id: string) => ({ id });
  const rows = orderWithBranches([t("b1"), t("a"), t("b2"), t("c")], { b1: "a", b2: "a" });
  assert.deepEqual(rows.map((r) => `${r.thread.id}:${r.depth}`), ["a:0", "b1:1", "b2:1", "c:0"]);
  const cyc = orderWithBranches([t("x"), t("y")], { x: "y", y: "x" });
  assert.equal(cyc.length, 2);
});

import { contextWindowFor, planCompaction, withSummary } from "../src/utils/contextWindow";
test("planCompaction streszcza starsze wiadomości dopiero blisko limitu i kończy się na wiadomości użytkownika", () => {
  const msg = (role: "user" | "assistant", n: number) => ({ role, content: "x".repeat(n) });
  const small = [msg("user", 100), msg("assistant", 100)];
  assert.equal(planCompaction(small, 10_000), null);
  const big = Array.from({ length: 20 }, (_, i) => msg(i % 2 ? "assistant" : "user", 2000));
  const plan = planCompaction(big, 10_000);
  assert.ok(plan);
  assert.equal(plan!.recent[0].role, "user");
  assert.equal(plan!.older.length + plan!.recent.length, 20);
  const merged = withSummary("s", plan!.recent);
  assert.equal(merged[0].role, "user");
  assert.equal(merged[1].role, "assistant");
});
test("contextWindowFor rozpoznaje rodziny modeli", () => {
  assert.equal(contextWindowFor({ id: "x", name: "Gemini 3", family: "Gemini" }), 1_000_000);
  assert.equal(contextWindowFor({ id: "x", name: "Claude Opus", family: "Claude" }), 200_000);
});

import { expandTemplate, validateTemplateName } from "../src/utils/templates";
test("szablony: podstawianie argumentu i walidacja nazw", () => {
  assert.equal(expandTemplate("Przetłumacz: {{tekst}}", "cześć"), "Przetłumacz: cześć");
  assert.equal(expandTemplate("Zrób review", "kod"), "Zrób review\n\nkod");
  assert.equal(expandTemplate("Zrób review", ""), "Zrób review");
  assert.ok(validateTemplateName("pr"));
  assert.ok(validateTemplateName("a b"));
  assert.equal(validateTemplateName("tłumacz"), null);
});

import { addImportedThread, clearLocalData, parseThreadExport } from "../src/utils/dataTools";
test("import pojedynczej rozmowy: rozpoznanie, kolizja id i czyszczenie danych", () => {
  const json = JSON.stringify({ id: "t1", title: "A", messages: [{ id: "m1", kind: "user", content: "hej" }] });
  const t = parseThreadExport(json)!;
  assert.equal(t.title, "A");
  assert.equal(parseThreadExport('{"format":"kaskada-backup"}'), null);
  assert.equal(parseThreadExport("nie json"), null);
  const list = addImportedThread([{ ...t }], t, () => "nowe");
  assert.deepEqual(list.map((x) => x.id), ["nowe", "t1"]);
  const store: Record<string, unknown> = { kaskada_memory_v1: "x", cascade_ts_api_keys_v2: "k", inne: "y", removeItem(key: string) { delete store[key]; } };
  assert.equal(clearLocalData(store as unknown as Storage, false), 1);
  assert.deepEqual(Object.keys(store).filter((x) => x !== "removeItem").sort(), ["cascade_ts_api_keys_v2", "inne"]);
});

import { evaluateExpression, parseToolCalls, runTool } from "../src/utils/tools";
test("narzędzia: parsowanie bloków, kalkulator bez eval i błędy", async () => {
  const calls = parseToolCalls('tekst\n```tool\n{"name":"calc","expression":"2+2"}\n```\n```tool\nzły json\n```');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "calc");
  assert.equal(evaluateExpression("(12,5*4)/3"), 50 / 3);
  assert.equal(evaluateExpression("2^3^2"), 512);
  assert.equal(evaluateExpression("-3+10%4"), -1);
  assert.throws(() => evaluateExpression("process.exit()"));
  assert.throws(() => evaluateExpression("1/0"));
  assert.match(await runTool({ name: "calc", args: { expression: "0.1+0.2" } }), /= 0\.3$/);
  assert.match(await runTool({ name: "nieistnieje", args: {} }), /nieznane/);
  assert.match(await runTool({ name: "now", args: {} }, undefined, new Date("2026-12-18T10:00:00Z")), /2026/);
});

import { buildSharePayload, newShareId, parseShareHash, parseSharePayload, shareUrl } from "../src/utils/share";
test("udostępnianie: payload bez załączników, limit rozmiaru, id i adres", () => {
  const msgs = [
    { id: "1", kind: "user" as const, content: "Cześć", attachments: [{ id: "a", name: "x.png", mimeType: "image/png", kind: "image" as const, size: 1, dataUrl: "data:..." }] },
    { id: "2", kind: "assistant" as const, content: "Hej", meta: { modelName: "GPT" } as never },
    { id: "3", kind: "system-error" as const, content: "błąd" },
  ];
  const built = buildSharePayload("Tytuł", msgs as never, 5);
  assert.ok("json" in built);
  const parsed = parseSharePayload((built as { json: string }).json)!;
  assert.equal(parsed.messages.length, 2);
  assert.ok(!(built as { json: string }).json.includes("data:"));
  assert.ok("error" in buildSharePayload("x", [] as never));
  assert.ok("error" in buildSharePayload("x", [{ id: "1", kind: "user", content: "a".repeat(700_000) }] as never));
  const id = newShareId();
  assert.match(id, /^[A-Za-z0-9_-]{24}$/);
  assert.equal(parseShareHash(`#/s/${id}`), id);
  assert.equal(parseShareHash("#/s/krotkie"), null);
  assert.equal(shareUrl(id, "https://x.github.io", "/kaskada-ai/"), `https://x.github.io/kaskada-ai/#/s/${id}`);
  assert.equal(parseSharePayload("nie json"), null);
});

import { applyPick } from "../src/utils/compareStats";
test("applyPick: shown liczone raz, zmiana decyzji przenosi wygraną", () => {
  const store: Record<string, { shown: number; wins: number }> = {};
  const picks: Record<string, string> = {};
  applyPick(store, picks, "m1", ["A", "B"], "A");
  applyPick(store, picks, "m1", ["A", "B"], "B");
  applyPick(store, picks, "m1", ["A", "B"], "B");
  assert.deepEqual(store, { A: { shown: 1, wins: 0 }, B: { shown: 1, wins: 1 } });
  applyPick(store, picks, "m2", ["A", "B"], "A");
  assert.deepEqual(store, { A: { shown: 2, wins: 1 }, B: { shown: 2, wins: 1 } });
});
import { extractImageB64, describeImageError } from "../src/services/imageGen";
test("imageGen: odczyt b64 i komunikaty błędów", () => {
  assert.equal(extractImageB64({ data: [{ b64_json: "x".repeat(200) }] })?.length, 200);
  assert.equal(extractImageB64({ data: [] }), null);
  assert.match(describeImageError(400, "content_policy_violation"), /polityka/);
  assert.match(describeImageError(401, ""), /odrzucony/);
});

import { windowMessages } from "../src/utils/chat";
test("windowMessages zwraca ostatnie wiadomości i liczbę ukrytych", () => {
  const list = Array.from({ length: 100 }, (_, i) => i);
  const w = windowMessages(list, 60);
  assert.equal(w.shown.length, 60);
  assert.equal(w.shown[0], 40);
  assert.equal(w.hidden, 40);
  assert.equal(windowMessages([1, 2], 60).hidden, 0);
});
