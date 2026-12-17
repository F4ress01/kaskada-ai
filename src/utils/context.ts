import { getProject } from "./projects";
import { memoryPrompt } from "./memory";

/** Składa instrukcję systemową z: bazowej instrukcji, instrukcji projektu i pamięci użytkownika. */
export function composeSystemPrompt(base: string, groupId: string | undefined): string {
  const project = groupId ? getProject(groupId).instructions.trim() : "";
  const parts = [
    base.trim(),
    project ? `[INSTRUKCJA PROJEKTU]\n${project}` : "",
    memoryPrompt(),
  ].filter(Boolean);
  return parts.join("\n\n");
}
