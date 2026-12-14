import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  getSavedGitHubAccounts,
  getStoredGitHubToken,
  previewBranch,
  previewPullRequest,
  removeSavedGitHubAccount,
  saveGitHubAccount,
  setStoredGitHubToken,
  subscribeGitHubTokenChange,
  suggestBranchName,
  switchStoredGitHubAccount,
  verifyGitHubToken,
} from "../src/services/githubService";

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  },
});

beforeEach(() => {
  store.clear();
});

test("subskrypcja tokena GitHub reaguje tylko na faktyczne zmiany i poprawnie się wypisuje", () => {
  let calls = 0;
  const unsubscribe = subscribeGitHubTokenChange(() => {
    calls += 1;
  });

  setStoredGitHubToken("ghp_abc");
  assert.equal(getStoredGitHubToken(), "ghp_abc");
  assert.equal(calls, 1);

  setStoredGitHubToken("  ghp_abc ");
  assert.equal(calls, 1);

  setStoredGitHubToken("");
  assert.equal(getStoredGitHubToken(), "");
  assert.equal(calls, 2);

  unsubscribe();
  setStoredGitHubToken("ghp_xyz");
  assert.equal(calls, 2);
});

test("verifyGitHubToken rozpoznaje zakres repo, brak repo oraz token fine-grained", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ login: "janek" }), {
        status: 200,
        headers: { "content-type": "application/json", "x-oauth-scopes": "read:user, user:email" },
      })) as typeof fetch;

    const readOnly = await verifyGitHubToken("gho_1");
    assert.equal(readOnly.login, "janek");
    assert.equal(readOnly.hasRepoScope, false);
    assert.equal(readOnly.isFineGrained, false);

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ login: "janek" }), {
        status: 200,
        headers: { "content-type": "application/json", "x-oauth-scopes": "repo, read:user" },
      })) as typeof fetch;

    const full = await verifyGitHubToken("gho_2");
    assert.equal(full.hasRepoScope, true);

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ login: "janek" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;

    const fineGrained = await verifyGitHubToken("github_pat_3");
    assert.equal(fineGrained.isFineGrained, true);
    assert.equal(fineGrained.hasRepoScope, true);

    globalThis.fetch = (async () => new Response("Unauthorized", { status: 401 })) as typeof fetch;
    await assert.rejects(() => verifyGitHubToken("bad"), /401/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("previewBranch i previewPullRequest weryfikują istnienie gałęzi i konflikty", async () => {
  const originalFetch = globalThis.fetch;
  const working = suggestBranchName();
  const existingHeads = new Set(["main", working]);

  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/repos/owner/repo")) {
        return new Response(JSON.stringify({ default_branch: "main" }), { status: 200 });
      }
      const match = url.match(/\/git\/ref\/heads\/(.+)$/);
      if (match) {
        const branchName = decodeURIComponent(match[1]);
        if (existingHeads.has(branchName)) {
          return new Response(JSON.stringify({ ref: `refs/heads/${branchName}` }), { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    await assert.rejects(
      () => previewBranch("tok", { action: "create_branch", repo: "owner/repo" }),
      /Wymagana jest nazwa nowej gałęzi/
    );

    const br = await previewBranch("tok", {
      action: "create_branch",
      repo: "owner/repo",
      branch: "feature/nowa",
      fromBranch: "main",
    });
    assert.equal(br.branchExists, false);
    assert.equal(br.fromBranchExists, true);
    assert.equal(br.defaultBranch, "main");

    const pr = await previewPullRequest("tok", {
      action: "pull_request",
      repo: "owner/repo",
      title: "Test PR",
    });
    assert.equal(pr.head, working);
    assert.equal(pr.base, "main");
    assert.equal(pr.headExists, true);
    assert.equal(pr.baseExists, true);
    assert.equal(pr.sameBranch, false);

    const samePr = await previewPullRequest("tok", {
      action: "pull_request",
      repo: "owner/repo",
      head: "main",
      base: "main",
    });
    assert.equal(samePr.sameBranch, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("zapisane konta GitHub można dodawać, przełączać i usuwać", () => {
  saveGitHubAccount({
    login: "alice",
    name: "Alice",
    token: "gho_alice",
    accessType: "oauth",
    updatedAt: 100,
  });
  saveGitHubAccount({
    login: "bob",
    token: "github_pat_bob",
    accessType: "pat",
    updatedAt: 200,
  });

  const list = getSavedGitHubAccounts();
  assert.equal(list.length, 2);
  assert.equal(list[0].login, "bob");

  const switched = switchStoredGitHubAccount("alice");
  assert.equal(switched?.login, "alice");
  assert.equal(getStoredGitHubToken(), "gho_alice");

  const afterRemove = removeSavedGitHubAccount("alice");
  assert.equal(afterRemove.length, 1);
  assert.equal(afterRemove[0].login, "bob");
  assert.equal(getStoredGitHubToken(), "github_pat_bob");

  const empty = removeSavedGitHubAccount("bob");
  assert.equal(empty.length, 0);
  assert.equal(getStoredGitHubToken(), "");
});

