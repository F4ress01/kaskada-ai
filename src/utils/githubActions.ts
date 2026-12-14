import type { GitHubActionPayload } from "../services/githubService";

export function tryParseGitHubAction(lang: string, code: string): GitHubActionPayload | null {
  const l = lang.toLowerCase();
  const isCandidate =
    l === "github-action" ||
    l === "github_action" ||
    l === "github" ||
    l === "gh" ||
    l === "git" ||
    l === "json";

  if (!isCandidate) return null;

  try {
    const data = JSON.parse(code.trim());
    if (
      data &&
      typeof data === "object" &&
      typeof data.action === "string" &&
      /^(commit|create_file|edit_file|pull_request|create_branch|read_file)$/i.test(data.action) &&
      typeof data.repo === "string"
    ) {
      return data as GitHubActionPayload;
    }
  } catch {
    // not JSON
  }
  return null;
}

export interface BatchGitHubWriteItem {
  id: string;
  payload: GitHubActionPayload;
}

export function isGitHubWritePayload(payload: GitHubActionPayload): boolean {
  const action = payload.action?.toLowerCase();
  return (
    (action === "commit" || action === "create_file" || action === "edit_file") &&
    Boolean(payload.path) &&
    typeof payload.content === "string"
  );
}

export function extractBatchGitHubWrites(markdown: string): BatchGitHubWriteItem[] {
  const matches = [...markdown.matchAll(/```([a-zA-Z0-9_+-]+)\n([\s\S]*?)```/g)];
  const items: BatchGitHubWriteItem[] = [];
  matches.forEach((m, index) => {
    const parsed = tryParseGitHubAction(m[1] || "", m[2] || "");
    if (parsed && isGitHubWritePayload(parsed)) {
      items.push({
        id: `${parsed.repo}:${parsed.path}:${index}`,
        payload: parsed,
      });
    }
  });
  return items;
}
