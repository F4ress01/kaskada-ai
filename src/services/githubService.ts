import { openLocal, sealLocal } from "../utils/crypto";

export interface GitHubRepo {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  description: string | null;
  default_branch: string;
  html_url: string;
  updated_at: string;
  owner?: {
    login: string;
  };
}

export interface GitHubContentItem {
  name: string;
  path: string;
  sha: string;
  size: number;
  type: "file" | "dir";
  download_url: string | null;
}

export type GitHubActionType =
  | "commit"
  | "create_file"
  | "edit_file"
  | "pull_request"
  | "create_branch"
  | "read_file";

export interface GitHubActionPayload {
  action: GitHubActionType;
  repo: string; // "owner/repo" or "repo"
  path?: string;
  content?: string;
  message?: string;
  branch?: string;
  title?: string;
  body?: string;
  head?: string;
  base?: string;
  fromBranch?: string;
}

export interface GitHubActionResult {
  success: boolean;
  message: string;
  url?: string;
  number?: number;
  sha?: string;
  content?: string;
}

const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_TOKEN_KEY = "kaskada_github_token";
const GITHUB_ACCOUNTS_KEY = "kaskada_github_accounts_v1";
const tokenListeners = new Set<() => void>();

export interface SavedGitHubAccount {
  login: string;
  name?: string;
  token: string;
  accessType: "oauth" | "pat";
  updatedAt: number;
}

export function getSavedGitHubAccounts(): SavedGitHubAccount[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(GITHUB_ACCOUNTS_KEY);
    if (!raw) return [];
    const decrypted = openLocal(raw, GITHUB_ACCOUNTS_KEY);
    if (!decrypted) return [];
    const parsed = JSON.parse(decrypted) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedGitHubAccount =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as SavedGitHubAccount).login === "string" &&
        typeof (item as SavedGitHubAccount).token === "string"
    );
  } catch {
    return [];
  }
}

export function saveGitHubAccount(account: SavedGitHubAccount): SavedGitHubAccount[] {
  if (typeof localStorage === "undefined") return [];
  const cleanLogin = account.login.trim();
  const cleanToken = account.token.trim();
  if (!cleanLogin || !cleanToken) return getSavedGitHubAccounts();
  const existing = getSavedGitHubAccounts().filter(
    (a) => a.login.toLowerCase() !== cleanLogin.toLowerCase()
  );
  const next: SavedGitHubAccount[] = [
    {
      login: cleanLogin,
      ...(account.name ? { name: account.name } : {}),
      token: cleanToken,
      accessType: account.accessType,
      updatedAt: account.updatedAt || Date.now(),
    },
    ...existing,
  ].slice(0, 10);
  localStorage.setItem(GITHUB_ACCOUNTS_KEY, sealLocal(JSON.stringify(next), GITHUB_ACCOUNTS_KEY));
  return next;
}

export function removeSavedGitHubAccount(login: string): SavedGitHubAccount[] {
  if (typeof localStorage === "undefined") return [];
  const target = login.trim().toLowerCase();
  const existing = getSavedGitHubAccounts();
  const removed = existing.find((a) => a.login.toLowerCase() === target);
  const next = existing.filter((a) => a.login.toLowerCase() !== target);
  localStorage.setItem(GITHUB_ACCOUNTS_KEY, sealLocal(JSON.stringify(next), GITHUB_ACCOUNTS_KEY));
  if (removed && getStoredGitHubToken() === removed.token) {
    setStoredGitHubToken(next[0]?.token ?? "");
  }
  return next;
}

export function switchStoredGitHubAccount(login: string): SavedGitHubAccount | null {
  const target = login.trim().toLowerCase();
  const found = getSavedGitHubAccounts().find((a) => a.login.toLowerCase() === target);
  if (!found) return null;
  saveGitHubAccount({ ...found, updatedAt: Date.now() });
  setStoredGitHubToken(found.token);
  return found;
}

function notifyTokenListeners(): void {
  tokenListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribeGitHubTokenChange(listener: () => void): () => void {
  tokenListeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === GITHUB_TOKEN_KEY || e.key === null) {
      listener();
    }
  };
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    tokenListeners.delete(listener);
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

export class GitHubHttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function contentsUrl(owner: string, repo: string, path: string): string {
  const segments = path.replace(/^\/+/, "").split("/");
  if (segments.some((part) => part === "." || part === "..")) {
    throw new Error(`Niedozwolona ścieżka: ${path}`);
  }
  if ([owner, repo].some((part) => !/^[A-Za-z0-9_.-]+$/.test(part) || part === "." || part === "..")) {
    throw new Error(`Nieprawidłowe repozytorium: ${owner}/${repo}`);
  }
  const safePath = segments.map(encodeURIComponent).join("/");
  return `${GITHUB_API_BASE}/repos/${owner}/${repo}/contents/${safePath}`;
}

export async function getDefaultBranch(token: string, owner: string, repo: string): Promise<string> {
  const res = await fetch(`${GITHUB_API_BASE}/repos/${owner}/${repo}`, { headers: getHeaders(token) });
  if (!res.ok) throw new GitHubHttpError(`Nie udało się otworzyć repozytorium (${res.status}).`, res.status);
  const data = await res.json();
  return data.default_branch || "main";
}

async function branchExists(token: string, owner: string, repo: string, branch: string): Promise<boolean> {
  const res = await fetch(
    `${GITHUB_API_BASE}/repos/${owner}/${repo}/git/ref/heads/${branch.split("/").map(encodeURIComponent).join("/")}`,
    { headers: getHeaders(token) }
  );
  if (res.ok) return true;
  if (res.status === 404) return false;
  throw new GitHubHttpError(`Nie udało się sprawdzić gałęzi (${res.status}).`, res.status);
}

export function getStoredGitHubToken(): string {
  if (typeof localStorage === "undefined") return "";
  const raw = localStorage.getItem(GITHUB_TOKEN_KEY);
  return raw ? openLocal(raw, GITHUB_TOKEN_KEY) : "";
}

export function setStoredGitHubToken(token: string): void {
  if (typeof localStorage === "undefined") return;
  const clean = token.trim();
  const prev = getStoredGitHubToken();
  if (clean) {
    localStorage.setItem(GITHUB_TOKEN_KEY, sealLocal(clean, GITHUB_TOKEN_KEY));
  } else {
    localStorage.removeItem(GITHUB_TOKEN_KEY);
  }
  if (prev !== clean) {
    notifyTokenListeners();
  }
}

function getHeaders(token: string) {
  return {
    Authorization: `Bearer ${token.trim()}`,
    Accept: "application/vnd.github.v3+json",
    "Content-Type": "application/json",
  };
}

export interface GitHubTokenInfo {
  login: string;
  name?: string;
  scopes: string[];
  isFineGrained: boolean;
  hasRepoScope: boolean;
}

export async function verifyGitHubToken(token: string): Promise<GitHubTokenInfo> {
  const clean = token.trim();
  if (!clean) {
    throw new Error("Podaj token GitHub.");
  }
  const res = await fetch(`${GITHUB_API_BASE}/user`, {
    headers: getHeaders(clean),
  });
  if (!res.ok) {
    if (res.status === 401) {
      throw new GitHubHttpError("Nieprawidłowy lub wygasły token GitHub (401).", 401);
    }
    throw new GitHubHttpError(`Błąd weryfikacji tokena GitHub (${res.status}).`, res.status);
  }
  const user = (await res.json()) as { login: string; name?: string };
  const rawScopes = res.headers.get("x-oauth-scopes");
  const scopes = rawScopes
    ? rawScopes
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const isFineGrained = rawScopes === null || scopes.length === 0;
  const hasRepoScope = isFineGrained || scopes.includes("repo") || scopes.includes("public_repo");
  return {
    login: user.login,
    name: user.name,
    scopes,
    isFineGrained,
    hasRepoScope,
  };
}

export async function getCurrentUser(token: string): Promise<{ login: string; name?: string }> {
  const res = await fetch(`${GITHUB_API_BASE}/user`, {
    headers: getHeaders(token),
  });
  if (!res.ok) {
    throw new Error(`Błąd pobierania danych użytkownika GitHub (${res.status})`);
  }
  return res.json();
}

export async function fetchRepositories(token: string): Promise<GitHubRepo[]> {
  const res = await fetch(`${GITHUB_API_BASE}/user/repos?sort=updated&per_page=100`, {
    headers: getHeaders(token),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Błąd pobierania repozytoriów (${res.status}): ${errText || res.statusText}`);
  }
  return res.json();
}

export async function createRepository(
  token: string,
  name: string,
  description: string,
  isPrivate: boolean
): Promise<GitHubRepo> {
  const res = await fetch(`${GITHUB_API_BASE}/user/repos`, {
    method: "POST",
    headers: getHeaders(token),
    body: JSON.stringify({
      name: name.trim(),
      description: description.trim(),
      private: isPrivate,
      auto_init: true,
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Błąd tworzenia repozytorium (${res.status}): ${errText || res.statusText}`);
  }
  return res.json();
}

export async function fetchRepoContents(
  token: string,
  owner: string,
  repo: string,
  path = ""
): Promise<GitHubContentItem[]> {
  const url = contentsUrl(owner, repo, path);
  const res = await fetch(url, {
    headers: getHeaders(token),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Błąd pobierania zawartości (${res.status}): ${errText || res.statusText}`);
  }
  const data = await res.json();
  if (Array.isArray(data)) {
    return data;
  }
  return [data];
}

export async function getFileContent(
  token: string,
  owner: string,
  repo: string,
  path: string,
  ref?: string
): Promise<{ content: string; sha: string }> {
  const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
  const url = `${contentsUrl(owner, repo, path)}${query}`;
  const res = await fetch(url, {
    headers: getHeaders(token),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new GitHubHttpError(`Błąd pobierania pliku (${res.status}): ${errText || res.statusText}`, res.status);
  }
  const data = await res.json();
  if (Array.isArray(data) || data.encoding !== "base64") {
    // Pliki >1 MB i katalogi nie mają treści — pusty wynik groziłby nadpisaniem pliku.
    throw new Error(`Nie można odczytać "${path}" (katalog albo plik większy niż 1 MB).`);
  }
  let decoded = "";
  if (data.content) {
    try {
      const cleaned = data.content.replace(/\s/g, "");
      const binString = atob(cleaned);
      const bytes = Uint8Array.from(binString, (m) => m.codePointAt(0)!);
      decoded = new TextDecoder().decode(bytes);
    } catch {
      decoded = atob(data.content);
    }
  }
  return { content: decoded, sha: data.sha };
}

export async function updateFileContent(
  token: string,
  owner: string,
  repo: string,
  path: string,
  content: string,
  message: string,
  sha: string,
  branch = "main"
): Promise<{ commitSha: string; htmlUrl?: string }> {
  const url = contentsUrl(owner, repo, path);
  const encodedContent = btoa(unescape(encodeURIComponent(content)));

  const res = await fetch(url, {
    method: "PUT",
    headers: getHeaders(token),
    body: JSON.stringify({
      message: message.trim() || `Aktualizacja pliku ${path} przez Kaskada AI`,
      content: encodedContent,
      sha,
      branch,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Błąd zapisu pliku (${res.status}): ${errText || res.statusText}`);
  }

  const data = await res.json();
  return {
    commitSha: data.commit?.sha || "",
    htmlUrl: data.content?.html_url || data.commit?.html_url,
  };
}

export async function createOrUpdateFile(
  token: string,
  owner: string,
  repo: string,
  path: string,
  content: string,
  message: string,
  branch = "main",
  /** sha z podglądu zmian; null = plik ma być nowy. GitHub odrzuci zapis, jeśli plik się zmienił. */
  expectedSha: string | null = null
): Promise<{ commitSha: string; htmlUrl?: string }> {
  const sha = expectedSha;

  const url = contentsUrl(owner, repo, path);
  const encodedContent = btoa(unescape(encodeURIComponent(content)));

  const bodyPayload: Record<string, unknown> = {
    message: message.trim() || `Kaskada AI: modyfikacja ${path}`,
    content: encodedContent,
    branch,
  };
  if (sha) {
    bodyPayload.sha = sha;
  }

  const res = await fetch(url, {
    method: "PUT",
    headers: getHeaders(token),
    body: JSON.stringify(bodyPayload),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Błąd tworzenia/edycji pliku (${res.status}): ${errText || res.statusText}`);
  }

  const data = await res.json();
  return {
    commitSha: data.commit?.sha || "",
    htmlUrl: data.content?.html_url || data.commit?.html_url,
  };
}

export async function createBranch(
  token: string,
  owner: string,
  repo: string,
  branchName: string,
  fromBranch = "main"
): Promise<{ ref: string; sha: string; htmlUrl: string }> {
  // 1. Get SHA of base branch
  let baseSha = "";
  const refRes = await fetch(
    `${GITHUB_API_BASE}/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(fromBranch)}`,
    { headers: getHeaders(token) }
  );

  if (refRes.ok) {
    const refData = await refRes.json();
    baseSha = refData.object?.sha || "";
  } else {
    // Fallback: look up default branch
    const repoRes = await fetch(`${GITHUB_API_BASE}/repos/${owner}/${repo}`, {
      headers: getHeaders(token),
    });
    if (!repoRes.ok) throw new Error(`Nie odnaleziono gałęzi bazowej "${fromBranch}".`);
    const repoData = await repoRes.json();
    const defBranch = repoData.default_branch || "main";
    const defRef = await fetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(defBranch)}`,
      { headers: getHeaders(token) }
    );
    if (!defRef.ok) throw new Error(`Nie udało się pobrać SHA gałęzi ${defBranch}`);
    const defData = await defRef.json();
    baseSha = defData.object?.sha || "";
  }

  // 2. Create the branch ref
  const cleanBranch = branchName.replace(/^refs\/heads\//, "");
  const createRes = await fetch(`${GITHUB_API_BASE}/repos/${owner}/${repo}/git/refs`, {
    method: "POST",
    headers: getHeaders(token),
    body: JSON.stringify({
      ref: `refs/heads/${cleanBranch}`,
      sha: baseSha,
    }),
  });

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Błąd tworzenia gałęzi (${createRes.status}): ${errText || createRes.statusText}`);
  }

  const data = await createRes.json();
  return {
    ref: data.ref,
    sha: baseSha,
    htmlUrl: `https://github.com/${owner}/${repo}/tree/${cleanBranch}`,
  };
}

export async function createPullRequest(
  token: string,
  owner: string,
  repo: string,
  title: string,
  body: string,
  head: string,
  base = "main"
): Promise<{ number: number; htmlUrl: string; title: string }> {
  const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls`;
  const res = await fetch(url, {
    method: "POST",
    headers: getHeaders(token),
    body: JSON.stringify({
      title: title.trim(),
      body: body.trim(),
      head: head.trim(),
      base: base.trim(),
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Błąd tworzenia Pull Requesta (${res.status}): ${errText || res.statusText}`);
  }

  const data = await res.json();
  return {
    number: data.number,
    htmlUrl: data.html_url,
    title: data.title,
  };
}

export async function parseOwnerAndRepo(
  token: string,
  rawRepo: string
): Promise<{ owner: string; repo: string }> {
  const cleaned = rawRepo.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "");
  if (cleaned.includes("/")) {
    const [owner, repo] = cleaned.split("/");
    return { owner, repo };
  }
  // No slash provided; lookup authenticated user
  const user = await getCurrentUser(token);
  return { owner: user.login, repo: cleaned };
}

export interface CommitPreview {
  owner: string;
  repo: string;
  path: string;
  branch: string;
  defaultBranch: string;
  branchExists: boolean;
  before: string;
  after: string;
  /** true, gdy plik na gałęzi docelowej różni się od wersji z gałęzi domyślnej */
  differsFromDefault: boolean;
  /** null = nowy plik */
  sha: string | null;
}

export function suggestBranchName(date = new Date()): string {
  return `kaskada/zmiany-${date.toISOString().slice(0, 10)}`;
}

export async function previewCommit(
  token: string,
  payload: GitHubActionPayload,
  branchOverride?: string
): Promise<CommitPreview> {
  if (!payload.path) throw new Error("Wymagana jest ścieżka do pliku (pole 'path').");
  if (typeof payload.content !== "string") {
    throw new Error("Brak pola 'content' — commit wyczyściłby plik.");
  }
  const { owner, repo } = await parseOwnerAndRepo(token, payload.repo);
  const defaultBranch = await getDefaultBranch(token, owner, repo);
  // Gałąź domyślna tylko wtedy, gdy użytkownik sam ją wpisze w podglądzie.
  const proposed = payload.branch && payload.branch !== defaultBranch ? payload.branch : suggestBranchName();
  const branch = branchOverride?.trim() || proposed;
  const exists = await branchExists(token, owner, repo, branch);

  let before = "";
  let sha: string | null = null;
  try {
    const file = await getFileContent(token, owner, repo, payload.path, exists ? branch : defaultBranch);
    before = file.content;
    sha = file.sha;
  } catch (err) {
    if (!(err instanceof GitHubHttpError && err.status === 404)) throw err;
  }
  let differsFromDefault = false;
  if (exists && branch !== defaultBranch) {
    try {
      differsFromDefault = (await getFileContent(token, owner, repo, payload.path, defaultBranch)).content !== before;
    } catch {
      differsFromDefault = sha !== null;
    }
  }
  return {
    differsFromDefault,
    owner,
    repo,
    path: payload.path,
    branch,
    defaultBranch,
    branchExists: exists,
    before,
    after: payload.content,
    sha,
  };
}

export interface BranchPreview {
  owner: string;
  repo: string;
  branch: string;
  fromBranch: string;
  defaultBranch: string;
  branchExists: boolean;
  fromBranchExists: boolean;
}

export interface PullRequestPreview {
  owner: string;
  repo: string;
  title: string;
  body: string;
  head: string;
  base: string;
  defaultBranch: string;
  headExists: boolean;
  baseExists: boolean;
  sameBranch: boolean;
}

export async function previewBranch(
  token: string,
  payload: GitHubActionPayload,
  branchOverride?: string,
  fromBranchOverride?: string
): Promise<BranchPreview> {
  const branch = (branchOverride ?? payload.branch ?? payload.head ?? "").trim();
  if (!branch) {
    throw new Error("Wymagana jest nazwa nowej gałęzi (pole 'branch').");
  }
  const { owner, repo } = await parseOwnerAndRepo(token, payload.repo);
  const defaultBranch = await getDefaultBranch(token, owner, repo);
  const fromBranch = (fromBranchOverride ?? payload.fromBranch ?? payload.base ?? defaultBranch).trim() || defaultBranch;
  const [exists, fromExists] = await Promise.all([
    branchExists(token, owner, repo, branch),
    branchExists(token, owner, repo, fromBranch),
  ]);
  return {
    owner,
    repo,
    branch,
    fromBranch,
    defaultBranch,
    branchExists: exists,
    fromBranchExists: fromExists,
  };
}

export async function previewPullRequest(
  token: string,
  payload: GitHubActionPayload,
  overrides?: { title?: string; body?: string; head?: string; base?: string }
): Promise<PullRequestPreview> {
  const { owner, repo } = await parseOwnerAndRepo(token, payload.repo);
  const defaultBranch = await getDefaultBranch(token, owner, repo);
  let head = (overrides?.head ?? payload.head ?? payload.branch ?? "").trim();
  if (!head) {
    const working = suggestBranchName();
    if (await branchExists(token, owner, repo, working)) {
      head = working;
    } else {
      throw new Error("Wymagana jest nazwa gałęzi źródłowej PR (pole 'head').");
    }
  }
  const base = (overrides?.base ?? payload.base ?? defaultBranch).trim() || defaultBranch;
  const title = (overrides?.title ?? payload.title ?? "Aktualizacja kodu od Kaskada AI").trim();
  const body = (overrides?.body ?? payload.body ?? "Zmiany wygenerowane przez asystenta Kaskada AI.").trim();
  const [headExists, baseExists] = await Promise.all([
    branchExists(token, owner, repo, head),
    branchExists(token, owner, repo, base),
  ]);
  return {
    owner,
    repo,
    title,
    body,
    head,
    base,
    defaultBranch,
    headExists,
    baseExists,
    sameBranch: head === base,
  };
}

export async function applyCommit(
  token: string,
  preview: CommitPreview,
  message?: string
): Promise<GitHubActionResult> {
  const { owner, repo, path, branch } = preview;
  if (!preview.branchExists) {
    await createBranch(token, owner, repo, branch, preview.defaultBranch);
  }
  const res = await createOrUpdateFile(
    token,
    owner,
    repo,
    path,
    preview.after,
    message || `Aktualizacja ${path} przez Kaskada AI`,
    branch,
    preview.sha
  );
  return {
    success: true,
    message: `Zapisano ${path} w gałęzi ${branch}.`,
    url: res.htmlUrl || `https://github.com/${owner}/${repo}/blob/${branch}/${path}`,
    sha: res.commitSha,
  };
}

/** Akcje inne niż commit (wszystkie zapisy przechodzą przez podgląd i zatwierdzenie). */
export async function executeGitHubAction(
  token: string,
  actionPayload: GitHubActionPayload
): Promise<GitHubActionResult> {
  if (!token) {
    throw new Error("Brak tokena GitHub. Połącz konto GitHub lub podaj token osobisty.");
  }

  const { owner, repo } = await parseOwnerAndRepo(token, actionPayload.repo);
  const action = actionPayload.action.toLowerCase();

  switch (action) {
    case "create_branch": {
      const branchName = actionPayload.branch || actionPayload.head;
      if (!branchName) {
        throw new Error("Wymagana jest nazwa nowej gałęzi (pole 'branch').");
      }
      const fromBranch =
        actionPayload.fromBranch || actionPayload.base || (await getDefaultBranch(token, owner, repo));
      const res = await createBranch(token, owner, repo, branchName, fromBranch);

      return {
        success: true,
        message: `Pomyślnie utworzono gałąź "${branchName}" z "${fromBranch}".`,
        url: res.htmlUrl,
        sha: res.sha,
      };
    }

    case "pull_request": {
      const title = actionPayload.title || "Aktualizacja kodu od Kaskada AI";
      const body = actionPayload.body || "Zmiany wygenerowane przez asystenta Kaskada AI.";
      const head = actionPayload.head || actionPayload.branch;
      if (!head) {
        throw new Error("Wymagana jest nazwa gałęzi źródłowej PR (pole 'head').");
      }
      const base = actionPayload.base || (await getDefaultBranch(token, owner, repo));

      const res = await createPullRequest(token, owner, repo, title, body, head, base);

      return {
        success: true,
        message: `Pomyślnie utworzono Pull Request #${res.number}: ${res.title}.`,
        url: res.htmlUrl,
        number: res.number,
      };
    }

    case "read_file": {
      if (!actionPayload.path) {
        throw new Error("Wymagana jest ścieżka do pliku (pole 'path').");
      }
      let branch = actionPayload.branch;
      if (!branch) {
        // Po commicie z dzisiaj czytamy z gałęzi roboczej, żeby kolejna zmiana nie cofnęła poprzedniej.
        const working = suggestBranchName();
        branch = (await branchExists(token, owner, repo, working))
          ? working
          : await getDefaultBranch(token, owner, repo);
      }
      const fileData = await getFileContent(token, owner, repo, actionPayload.path, branch);

      return {
        success: true,
        message: `Pomyślnie odczytano plik ${actionPayload.path} z gałęzi ${branch} (${fileData.content.length} znaków).`,
        content: fileData.content,
        sha: fileData.sha,
        url: `https://github.com/${owner}/${repo}/blob/${branch}/${actionPayload.path}`,
      };
    }

    default:
      throw new Error(`Nieznana akcja GitHub: ${actionPayload.action}`);
  }
}

export async function fetchRepoTree(
  token: string,
  owner: string,
  repo: string,
  branch = "main"
): Promise<string[]> {
  try {
    let targetBranch = branch;
    let url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/git/trees/${encodeURIComponent(targetBranch)}?recursive=1`;
    let res = await fetch(url, { headers: getHeaders(token) });

    if (!res.ok) {
      // Fallback: look up default branch
      const repoRes = await fetch(`${GITHUB_API_BASE}/repos/${owner}/${repo}`, {
        headers: getHeaders(token),
      });
      if (repoRes.ok) {
        const repoData = await repoRes.json();
        targetBranch = repoData.default_branch || "main";
        url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/git/trees/${encodeURIComponent(targetBranch)}?recursive=1`;
        res = await fetch(url, { headers: getHeaders(token) });
      }
    }

    if (!res.ok) return [];

    const data = await res.json();
    if (Array.isArray(data.tree)) {
      return (data.tree as { type: string; path: string }[])
        .filter((item) => item.type === "blob")
        .map((item) => item.path);
    }
  } catch {
    // Ignore tree fetch failures
  }
  return [];
}

export interface PullRequestDiff {
  owner: string;
  repo: string;
  number: number;
  title: string;
  author: string;
  base: string;
  head: string;
  body: string;
  changedFiles: number;
  additions: number;
  deletions: number;
  diff: string;
  truncated: boolean;
}

const MAX_PR_DIFF_CHARS = 120_000;

/** Rozpoznaje adres PR (https://github.com/o/r/pull/12) albo skrót o/r#12. */
export function parsePullRequestRef(input: string): { owner: string; repo: string; number: number } | null {
  const text = input.trim();
  const url = /github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)/.exec(text);
  if (url) return { owner: url[1], repo: url[2], number: Number(url[3]) };
  const short = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#(\d+)$/.exec(text);
  if (short) return { owner: short[1], repo: short[2], number: Number(short[3]) };
  return null;
}

/** Pobiera opis i różnice Pull Requesta do przeglądu przez model (publiczne repozytoria działają bez tokenu). */
export async function fetchPullRequestDiff(owner: string, repo: string, number: number, token = ""): Promise<PullRequestDiff> {
  const base = `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls/${number}`;
  const auth: Record<string, string> = token ? { Authorization: `Bearer ${token.trim()}` } : {};
  const metaRes = await fetch(base, { headers: { ...auth, Accept: "application/vnd.github+json" } });
  if (!metaRes.ok) {
    throw new GitHubHttpError(
      metaRes.status === 404
        ? "Nie znaleziono Pull Requesta (prywatne repozytorium wymaga połączonego konta GitHub)."
        : `Nie udało się pobrać Pull Requesta (${metaRes.status}).`,
      metaRes.status
    );
  }
  const meta = (await metaRes.json()) as {
    title?: string; body?: string | null; user?: { login?: string }; base?: { ref?: string }; head?: { ref?: string };
    changed_files?: number; additions?: number; deletions?: number;
  };
  const diffRes = await fetch(base, { headers: { ...auth, Accept: "application/vnd.github.v3.diff" } });
  if (!diffRes.ok) throw new GitHubHttpError(`Nie udało się pobrać zmian PR (${diffRes.status}).`, diffRes.status);
  let diff = await diffRes.text();
  const truncated = diff.length > MAX_PR_DIFF_CHARS;
  if (truncated) diff = `${diff.slice(0, MAX_PR_DIFF_CHARS)}\n[...diff ucięty — PR jest większy niż limit ${MAX_PR_DIFF_CHARS} znaków]`;
  return {
    owner, repo, number,
    title: meta.title ?? "",
    author: meta.user?.login ?? "",
    base: meta.base?.ref ?? "",
    head: meta.head?.ref ?? "",
    body: (meta.body ?? "").slice(0, 4000),
    changedFiles: meta.changed_files ?? 0,
    additions: meta.additions ?? 0,
    deletions: meta.deletions ?? 0,
    diff,
    truncated,
  };
}

export interface CheckRunInfo {
  name: string;
  status: string;
  conclusion: string | null;
  url: string;
  summary: string;
}

export interface CiStatus {
  state: "pending" | "success" | "failure" | "none";
  runs: CheckRunInfo[];
}

/** Zbiera wynik kontroli (GitHub Actions i inne) dla gałęzi / commita. */
export function summarizeCheckRuns(runs: CheckRunInfo[]): CiStatus {
  if (runs.length === 0) return { state: "none", runs };
  const bad = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure"]);
  if (runs.some((r) => r.conclusion && bad.has(r.conclusion))) return { state: "failure", runs };
  if (runs.some((r) => r.status !== "completed")) return { state: "pending", runs };
  return { state: "success", runs };
}

export async function fetchCiStatus(token: string, owner: string, repo: string, ref: string): Promise<CiStatus> {
  const res = await fetch(`${GITHUB_API_BASE}/repos/${owner}/${repo}/commits/${encodeURIComponent(ref)}/check-runs?per_page=30`, {
    headers: getHeaders(token),
  });
  if (!res.ok) throw new GitHubHttpError(`Nie udało się pobrać wyników CI (${res.status}).`, res.status);
  const json = (await res.json()) as {
    check_runs?: { name?: string; status?: string; conclusion?: string | null; html_url?: string; output?: { title?: string | null; summary?: string | null; text?: string | null } }[];
  };
  const runs: CheckRunInfo[] = (json.check_runs ?? []).map((r) => ({
    name: r.name ?? "kontrola",
    status: r.status ?? "",
    conclusion: r.conclusion ?? null,
    url: r.html_url ?? "",
    summary: [r.output?.title, r.output?.summary, r.output?.text].filter(Boolean).join("\n").slice(0, 1500),
  }));
  return summarizeCheckRuns(runs);
}

export function formatCiReport(branch: string, status: CiStatus): string {
  const lines = status.runs.map((r) => `- ${r.conclusion ?? r.status}: ${r.name}${r.url ? ` (${r.url})` : ""}${r.summary && r.conclusion && r.conclusion !== "success" ? `\n  ${r.summary.replace(/\n/g, "\n  ")}` : ""}`);
  return `Wyniki CI dla gałęzi ${branch}:\n${lines.join("\n")}`;
}
