import { buildSearchContext, searchFree } from "./webSearch";

/**
 * Narzędzia wywoływane przez model w trybie agenta. Protokół tekstowy działa z każdym dostawcą:
 * model wypisuje blok ```tool {"name":"...", ...}```, aplikacja wykonuje narzędzie i odsyła wynik w następnej wiadomości.
 */
export const TOOLS_PROMPT = `[NARZĘDZIA]
Masz dostęp do narzędzi. Aby użyć narzędzia, wypisz w odpowiedzi osobny blok kodu o języku "tool" z jednym obiektem JSON, np.:
\`\`\`tool
{"name":"web_search","query":"aktualna stolica Australii"}
\`\`\`
Dostępne narzędzia:
- web_search {"query": "..."} — wyszukuje w Wikipedii i DuckDuckGo (krótkie streszczenia).
- calc {"expression": "(12.5*4)/3"} — dokładne obliczenia (+ - * / ^ % i nawiasy).
- now {} — aktualna data i godzina użytkownika.
Po bloku napisz tylko krótko, czego szukasz — aplikacja sama odeśle wynik, a Ty dokończ odpowiedź. Używaj narzędzi tylko wtedy, gdy są potrzebne.`;

export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

export const MAX_TOOL_ROUNDS = 3;

export function parseToolCalls(markdown: string): ToolCall[] {
  const calls: ToolCall[] = [];
  const re = /```tool\s*\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown)) && calls.length < 4) {
    try {
      const o = JSON.parse(m[1].trim()) as Record<string, unknown>;
      if (o && typeof o.name === "string") {
        const { name, ...args } = o;
        calls.push({ name, args });
      }
    } catch {
      // zły JSON — pomijamy blok
    }
  }
  return calls;
}

/** Bezpieczny kalkulator (bez eval): + - * / % ^, nawiasy, liczby dziesiętne, minus unarny. */
export function evaluateExpression(input: string): number {
  const src = input.replace(/,/g, ".").replace(/\s+/g, "").replace(/×/g, "*").replace(/÷/g, "/");
  if (!src || src.length > 200 || /[^0-9+\-*/%^().]/.test(src)) throw new Error("niedozwolone znaki w wyrażeniu");
  let i = 0;
  const peek = () => src[i];
  const number = (): number => {
    const start = i;
    while (i < src.length && /[0-9.]/.test(src[i])) i++;
    const n = Number(src.slice(start, i));
    if (start === i || Number.isNaN(n)) throw new Error("oczekiwano liczby");
    return n;
  };
  const primary = (): number => {
    if (peek() === "(") {
      i++;
      const v = expr();
      if (peek() !== ")") throw new Error("brak )");
      i++;
      return v;
    }
    if (peek() === "-") { i++; return -power(); }
    if (peek() === "+") { i++; return power(); }
    return number();
  };
  const power = (): number => {
    const base = primary();
    if (peek() === "^") { i++; return Math.pow(base, power()); }
    return base;
  };
  const term = (): number => {
    let v = power();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = src[i++];
      const r = power();
      if ((op === "/" || op === "%") && r === 0) throw new Error("dzielenie przez zero");
      v = op === "*" ? v * r : op === "/" ? v / r : v % r;
    }
    return v;
  };
  const expr = (): number => {
    let v = term();
    while (peek() === "+" || peek() === "-") {
      const op = src[i++];
      const r = term();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  };
  const result = expr();
  if (i !== src.length) throw new Error("nieoczekiwany znak");
  if (!Number.isFinite(result)) throw new Error("wynik poza zakresem");
  return result;
}

export async function runTool(call: ToolCall, signal?: AbortSignal, now = new Date()): Promise<string> {
  try {
    if (call.name === "web_search") {
      const q = String(call.args.query ?? "").trim();
      if (!q) return "błąd: brak pola query";
      const found = await searchFree(q, signal);
      return found.length ? buildSearchContext(found) : "Brak wyników dla tego zapytania.";
    }
    if (call.name === "calc") {
      const e = String(call.args.expression ?? "");
      return `${e} = ${Number(evaluateExpression(e).toPrecision(12))}`;
    }
    if (call.name === "now") {
      return now.toLocaleString("pl-PL", { dateStyle: "full", timeStyle: "medium" });
    }
    return `błąd: nieznane narzędzie „${call.name}"`;
  } catch (err) {
    return `błąd narzędzia ${call.name}: ${err instanceof Error ? err.message : "nieznany"}`;
  }
}

export function formatToolResults(results: { call: ToolCall; output: string }[]): string {
  return `[WYNIKI NARZĘDZI]\n${results
    .map((r) => `Narzędzie ${r.call.name} ${JSON.stringify(r.call.args)}:\n${r.output}`)
    .join("\n\n")}\n\nUżyj tych wyników i dokończ odpowiedź na pierwotne pytanie.`;
}
