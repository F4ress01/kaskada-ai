import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatThread } from "../src/types";
import {
  estimateThreadContextTokens,
  formatContextTokensLabel,
  groupThreadsByDate,
} from "../src/utils/chat";
import { extractBatchGitHubWrites } from "../src/utils/githubActions";
import { tokenizeCode } from "../src/utils/syntaxHighlight";

function makeThread(id: string, updatedAt: number): ChatThread {
  return {
    id,
    title: `Wątek ${id}`,
    groupId: "",
    updatedAt,
    messages: [],
  };
}

test("groupThreadsByDate poprawnie grupuje wątki po czasie", () => {
  const now = new Date(2026, 11, 14, 15, 30, 0).getTime();
  const todayTs = new Date(2026, 11, 14, 9, 0, 0).getTime();
  const yesterdayTs = new Date(2026, 11, 13, 18, 0, 0).getTime();
  const lastWeekTs = new Date(2026, 11, 10, 12, 0, 0).getTime();
  const olderTs = new Date(2026, 10, 20, 12, 0, 0).getTime();

  const grouped = groupThreadsByDate(
    [
      makeThread("t1", todayTs),
      makeThread("t2", yesterdayTs),
      makeThread("t3", lastWeekTs),
      makeThread("t4", olderTs),
    ],
    now
  );

  assert.deepEqual(
    grouped.map((g) => ({ label: g.label, ids: g.threads.map((t) => t.id) })),
    [
      { label: "Dzisiaj", ids: ["t1"] },
      { label: "Wczoraj", ids: ["t2"] },
      { label: "Ostatnie 7 dni", ids: ["t3"] },
      { label: "Starsze", ids: ["t4"] },
    ]
  );
});

test("tokenizeCode odtwarza dokładny kod źródłowy i rozpoznaje tokeny", () => {
  const samples: Array<{ lang: string; code: string; expectedTypes: string[] }> = [
    {
      lang: "typescript",
      code: `// komentarz\nconst sum = (a: number, b: number) => a + b + 42;\nconst label = "ok";\nsum(1, 2);`,
      expectedTypes: ["comment", "keyword", "function", "number", "string"],
    },
    {
      lang: "html",
      code: `<!-- nagłówek -->\n<div class="card" data-id="1">Cześć</div>`,
      expectedTypes: ["comment", "tag", "attr", "string"],
    },
    {
      lang: "css",
      code: `/* styl */\n.card { color: #ff00aa; padding: 12px; }`,
      expectedTypes: ["comment", "tag", "attr", "number"],
    },
    {
      lang: "json",
      code: `{"name": "Kaskada", "active": true, "count": 3}`,
      expectedTypes: ["attr", "string", "keyword", "number"],
    },
    {
      lang: "python",
      code: `# py\ndef greet(name):\n    return f"Hi {name}" if True else None`,
      expectedTypes: ["comment", "keyword", "function", "string"],
    },
  ];

  for (const sample of samples) {
    const tokens = tokenizeCode(sample.code, sample.lang);
    assert.equal(
      tokens.map((t) => t.text).join(""),
      sample.code,
      `Rekonstrukcja niepełna dla ${sample.lang}`
    );
    const seenTypes = new Set(tokens.map((t) => t.type));
    for (const expected of sample.expectedTypes) {
      assert.ok(seenTypes.has(expected as never), `Brak tokenu ${expected} dla ${sample.lang}`);
    }
  }
});

test("estimateThreadContextTokens i formatContextTokensLabel szacują rozmiar kontekstu", () => {
  const empty = estimateThreadContextTokens({ messages: [], systemPrompt: "", promptDraft: "" });
  assert.equal(empty, 0);
  assert.equal(formatContextTokensLabel(0), "0 tok");

  const tokens = estimateThreadContextTokens({
    systemPrompt: "Odpowiadaj zwięźle po polsku.",
    messages: [
      {
        id: "m1",
        kind: "user",
        content: "Sprawdź ten kod",
        attachments: [
          {
            id: "a1",
            name: "img.png",
            mimeType: "image/png",
            kind: "image",
            size: 1200,
          },
          {
            id: "a2",
            name: "app.ts",
            mimeType: "text/plain",
            kind: "text",
            size: 100,
            textContent: "export const a = 1;",
          },
        ],
      },
      {
        id: "m2",
        kind: "assistant",
        content: "Kod wygląda poprawnie.",
      },
      {
        id: "m3",
        kind: "system-switch",
        content: "Przełączono model",
      },
    ],
    promptDraft: "Dodaj jeszcze testy",
  });

  assert.ok(tokens > 960);
  assert.match(formatContextTokensLabel(tokens), /^~.+tok$/);
  assert.equal(formatContextTokensLabel(12400), "~12,4 tys. tok");
});

test("extractBatchGitHubWrites wyodrębnia tylko zamknięte operacje zapisu plików", () => {
  const markdown = [
    "Najpierw odczyt:",
    "```github-action",
    '{"action": "read_file", "repo": "user/app", "path": "src/a.ts"}',
    "```",
    "Zmiana 1:",
    "```github-action",
    '{"action": "commit", "repo": "user/app", "path": "src/a.ts", "content": "export const a = 1;"}',
    "```",
    "Zmiana 2:",
    "```github",
    '{"action": "create_file", "repo": "user/app", "path": "src/b.ts", "content": "export const b = 2;"}',
    "```",
    "Inny JSON (ignorowany):",
    "```json",
    '{"name": "kaskada"}',
    "```",
  ].join("\n");

  const writes = extractBatchGitHubWrites(markdown);
  assert.equal(writes.length, 2);
  assert.equal(writes[0].payload.path, "src/a.ts");
  assert.equal(writes[1].payload.path, "src/b.ts");
});

