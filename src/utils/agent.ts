/**
 * Tryb agenta: po odpowiedzi z kodem i testami aplikacja sama uruchamia testy w piaskownicy i — jeśli coś nie przechodzi —
 * odsyła wynik modelowi do poprawy (kilka rund). Zapisy do repozytorium nadal zatwierdzasz jedną kartą.
 */
const KEY = "kaskada_agent_v1";
export const MAX_AGENT_TEST_ROUNDS = 3;

export function isAgentMode(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function setAgentMode(on: boolean): void {
  try {
    if (on) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

import { TOOLS_PROMPT } from "./tools";

export const AGENT_PROMPT = `[TRYB AGENTA]
Pracuj iteracyjnie jak inżynier: gdy piszesz lub zmieniasz kod, dołącz testy w osobnym bloku kodu (describe/it/test + expect albo assert) — aplikacja uruchomi je sama i odeśle Ci wynik. Gdy testy nie przechodzą, popraw kod i pokaż pełną poprawioną wersję razem z testami. Nie pytaj o pozwolenie na kolejny krok; pytaj tylko, gdy brakuje informacji potrzebnych do decyzji.

${TOOLS_PROMPT}`;

export interface CodeBlock {
  lang: string;
  code: string;
}

export function extractCodeBlocks(markdown: string): CodeBlock[] {
  const blocks: CodeBlock[] = [];
  const re = /```([A-Za-z0-9_+-]*)\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown))) blocks.push({ lang: m[1] || "kod", code: m[2].trim() });
  return blocks;
}
