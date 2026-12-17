import { getProject } from "./projects";
import { memoryPrompt } from "./memory";
import { AGENT_PROMPT, isAgentMode } from "./agent";

/** Składa instrukcję systemową z: bazowej instrukcji, instrukcji projektu i pamięci użytkownika. */
export function composeSystemPrompt(base: string, groupId: string | undefined): string {
  const project = groupId ? getProject(groupId).instructions.trim() : "";
  const parts = [
    base.trim(),
    project ? `[INSTRUKCJA PROJEKTU]\n${project}` : "",
    memoryPrompt(),
    isAgentMode() ? AGENT_PROMPT : "",
  ].filter(Boolean);
  return parts.join("\n\n");
}
