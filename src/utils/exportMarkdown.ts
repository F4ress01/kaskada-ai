import type { ChatThread, ModelConfig, ThreadGroup } from "../types";
import { formatDuration, formatMessageCostLabel } from "./cost";

function slugifyFilename(title: string): string {
  const normalized = title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || "rozmowa-kaskada-ai";
}

function buildMetaLine(
  modelName: string,
  tokens: number | null | undefined,
  costStr: string,
  ms: number
): string {
  const parts: string[] = [modelName];
  parts.push(
    typeof tokens === "number"
      ? `${tokens.toLocaleString("pl-PL")} tok`
      : "brak danych o tokenach"
  );
  if (costStr) parts.push(costStr);
  const durationStr = formatDuration(ms);
  if (durationStr) parts.push(durationStr);
  return `> *${parts.join(" · ")}*`;
}

export function buildThreadMarkdown(
  thread: ChatThread,
  groups: ThreadGroup[],
  models: ModelConfig[]
): string {
  const groupName = thread.groupId
    ? groups.find((g) => g.id === thread.groupId)?.name
    : undefined;

  const lines: string[] = [
    `# ${thread.title}`,
    "",
    `- Eksport: ${new Date().toLocaleString("pl-PL")}`,
    ...(groupName ? [`- Grupa: ${groupName}`] : []),
    "",
    "---",
    "",
  ];

  for (const msg of thread.messages) {
    if (msg.kind === "user") {
      lines.push("## Użytkownik", "");
      if (msg.attachments && msg.attachments.length > 0) {
        lines.push(
          `Załączniki: ${msg.attachments.map((a) => `\`${a.name}\``).join(", ")}`,
          ""
        );
      }
      lines.push(msg.content, "", "---", "");
      continue;
    }

    if (msg.kind === "assistant") {
      const modelLabel = msg.meta ? msg.meta.modelName : "Asystent";
      lines.push(`## ${modelLabel}`, "");
      lines.push(msg.content, "");
      if (msg.meta) {
        const costStr = formatMessageCostLabel(msg.meta, models);
        lines.push(
          buildMetaLine(msg.meta.modelName, msg.meta.tokens, costStr, msg.meta.ms),
          ""
        );
      }
      lines.push("---", "");
      continue;
    }

    if (msg.kind === "assistant-compare" && msg.comparisons) {
      lines.push("## Porównanie modeli", "");
      for (const entry of msg.comparisons) {
        const isPreferred = msg.selectedCompareId === entry.id ? " *(wybrana odpowiedź)*" : "";
        lines.push(`### ${entry.modelName}${isPreferred}`, "");
        if (entry.error) {
          lines.push(`> Błąd: ${entry.error}`, "");
        } else {
          lines.push(entry.content, "");
          if (entry.meta) {
            const costStr = formatMessageCostLabel(entry.meta, models, entry.modelId);
            lines.push(
              buildMetaLine(entry.meta.modelName, entry.meta.tokens, costStr, entry.meta.ms),
              ""
            );
          }
        }
      }
      lines.push("---", "");
      continue;
    }

    if (msg.kind === "system-switch" || msg.kind === "system-error") {
      lines.push(`> *${msg.content}*`, "", "---", "");
    }
  }

  return lines.join("\n");
}

export function downloadThreadMarkdown(
  thread: ChatThread,
  groups: ThreadGroup[],
  models: ModelConfig[]
): void {
  const markdown = buildThreadMarkdown(thread, groups, models);
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${slugifyFilename(thread.title)}.md`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
