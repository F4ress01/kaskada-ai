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

export function getStoredGitHubToken(): string {
  if (typeof window === "undefined") return "";
  return localStorage.getItem(GITHUB_TOKEN_KEY) || "";
}

export function setStoredGitHubToken(token: string): void {
  if (typeof window === "undefined") return;
  const clean = token.trim();
  if (clean) {
    localStorage.setItem(GITHUB_TOKEN_KEY, clean);
  } else {
    localStorage.removeItem(GITHUB_TOKEN_KEY);
  }
}

function getHeaders(token: string) {
  return {
    Authorization: `Bearer ${token.trim()}`,
    Accept: "application/vnd.github.v3+json",
    "Content-Type": "application/json",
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
  const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/contents/${path}`;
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
  const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/contents/${path}${query}`;
  const res = await fetch(url, {
    headers: getHeaders(token),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Błąd pobierania pliku (${res.status}): ${errText || res.statusText}`);
  }
  const data = await res.json();
  let decoded = "";
  if (data.content && data.encoding === "base64") {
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
  const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/contents/${path}`;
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
  existingSha?: string
): Promise<{ commitSha: string; htmlUrl?: string }> {
  let sha = existingSha;
  if (!sha) {
    try {
      const existing = await getFileContent(token, owner, repo, path, branch);
      sha = existing.sha;
    } catch {
      // File does not exist yet; creating fresh
      sha = undefined;
    }
  }

  const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/contents/${path}`;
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
    case "commit":
    case "create_file":
    case "edit_file": {
      if (!actionPayload.path) {
        throw new Error("Wymagana jest ścieżka do pliku (pole 'path').");
      }
      const branch = actionPayload.branch || "main";
      const message = actionPayload.message || `Aktualizacja ${actionPayload.path} przez Kaskada AI`;
      const content = actionPayload.content ?? "";

      const res = await createOrUpdateFile(
        token,
        owner,
        repo,
        actionPayload.path,
        content,
        message,
        branch
      );

      return {
        success: true,
        message: `Pomyślnie zapisano plik ${actionPayload.path} w gałęzi ${branch}.`,
        url: res.htmlUrl || `https://github.com/${owner}/${repo}/blob/${branch}/${actionPayload.path}`,
        sha: res.commitSha,
      };
    }

    case "create_branch": {
      const branchName = actionPayload.branch || actionPayload.head;
      if (!branchName) {
        throw new Error("Wymagana jest nazwa nowej gałęzi (pole 'branch').");
      }
      const fromBranch = actionPayload.fromBranch || actionPayload.base || "main";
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
      const base = actionPayload.base || "main";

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
      const branch = actionPayload.branch || "main";
      const fileData = await getFileContent(token, owner, repo, actionPayload.path, branch);

      return {
        success: true,
        message: `Pomyślnie odczytano plik ${actionPayload.path} (${fileData.content.length} znaków).`,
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
