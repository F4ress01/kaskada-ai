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

const GITHUB_API_BASE = "https://api.github.com";

function getHeaders(token: string) {
  return {
    Authorization: `Bearer ${token.trim()}`,
    Accept: "application/vnd.github.v3+json",
    "Content-Type": "application/json",
  };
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
  path: string
): Promise<{ content: string; sha: string }> {
  const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/contents/${path}`;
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
): Promise<void> {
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
}
