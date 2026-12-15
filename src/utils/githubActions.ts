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

export interface ParsedGitHubActionBlock {
  index: number;
  rawJson: string;
  payload: GitHubActionPayload;
}

export interface BatchGitHubWriteItem {
  id: string;
  rawJson: string;
  payload: GitHubActionPayload;
}

export function buildGitHubActionKey(messageId: string | undefined, rawJson: string): string {
  const trimmed = rawJson.trim();
  return messageId ? `${messageId}::${trimmed}` : trimmed;
}

export function isGitHubWritePayload(payload: GitHubActionPayload): boolean {
  const action = payload.action?.toLowerCase();
  return (
    (action === "commit" || action === "create_file" || action === "edit_file") &&
    Boolean(payload.path) &&
    typeof payload.content === "string"
  );
}

export function extractGitHubActions(markdown: string): ParsedGitHubActionBlock[] {
  const blocks = markdown.split(/(```[\s\S]*?```)/g);
  const actions: ParsedGitHubActionBlock[] = [];
  blocks.forEach((block, index) => {
    if (!block.startsWith("```") || !block.endsWith("```")) return;
    const raw = block.slice(3, -3);
    const match = raw.match(/^([a-zA-Z0-9_+-]+)\n([\s\S]*)$/);
    const lang = match ? match[1] : "kod";
    const code = (match ? match[2] : raw).trim();
    const parsed = tryParseGitHubAction(lang, code);
    if (parsed) {
      actions.push({ index, rawJson: code, payload: parsed });
    }
  });
  return actions;
}

export function extractBatchGitHubWrites(markdown: string): BatchGitHubWriteItem[] {
  const parsed = extractGitHubActions(markdown);
  const items: BatchGitHubWriteItem[] = [];
  parsed.forEach((entry, idx) => {
    if (isGitHubWritePayload(entry.payload)) {
      items.push({
        id: `${entry.payload.repo}:${entry.payload.path}:${idx}`,
        rawJson: entry.rawJson,
        payload: entry.payload,
      });
    }
  });
  return items;
}
