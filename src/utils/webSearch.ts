/**
 * Wyszukiwanie w sieci jako narzędzie modelu. Bezpośrednie API oferuje je tylko u niektórych dostawców:
 * Anthropic (narzędzie web_search) i OpenRouter (wtyczka "web"). Pozostali odpowiadają bez wyszukiwania.
 */
const KEY = "kaskada_web_search_v1";
export const WEB_SEARCH_PROVIDERS: readonly string[] = ["anthropic", "openrouter"];

export function isWebSearchOn(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function setWebSearchOn(on: boolean): void {
  try {
    if (on) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

export function providerSupportsWebSearch(provider: string | undefined): boolean {
  return Boolean(provider && WEB_SEARCH_PROVIDERS.includes(provider));
}

export interface WebSource {
  title: string;
  url: string;
}

/** Dopisek „Źródła” dołączany na końcu odpowiedzi (tylko adresy http/https, bez duplikatów). */
export function formatSources(sources: WebSource[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const s of sources) {
    if (!/^https?:\/\//i.test(s.url) || seen.has(s.url)) continue;
    seen.add(s.url);
    const title = (s.title || s.url).replace(/[\[\]\n]+/g, " ").trim().slice(0, 100);
    lines.push(`- [${title}](${s.url.replace(/\)/g, "%29")})`);
    if (lines.length >= 8) break;
  }
  return lines.length ? `\n\nŹródła:\n${lines.join("\n")}` : "";
}

/**
 * Wyszukiwanie dla dostawców bez własnego narzędzia: pobieramy najlepsze wyniki z Wikipedii (jedyne szeroko dostępne,
 * darmowe źródło z CORS) i dołączamy je do ostatniego pytania. To wiedza encyklopedyczna, nie pełne wyszukiwanie w sieci.
 */
export interface WikiResult {
  title: string;
  url: string;
  extract: string;
}

const WIKI_LANGS = ["pl", "en"] as const;

export async function searchWikipedia(query: string, signal?: AbortSignal, limit = 3): Promise<WikiResult[]> {
  const q = query.replace(/\s+/g, " ").trim().slice(0, 200);
  if (!q) return [];
  const results: WikiResult[] = [];
  for (const lang of WIKI_LANGS) {
    try {
      const params = new URLSearchParams({
        action: "query",
        format: "json",
        origin: "*",
        generator: "search",
        gsrsearch: q,
        gsrlimit: String(limit),
        prop: "extracts|info",
        exintro: "1",
        explaintext: "1",
        exchars: "700",
        inprop: "url",
      });
      const res = await fetch(`https://${lang}.wikipedia.org/w/api.php?${params}`, {
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as { query?: { pages?: Record<string, { title: string; fullurl?: string; extract?: string; index?: number }> } };
      const pages = Object.values(json.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      for (const p of pages) {
        if (p.extract && p.fullurl) results.push({ title: p.title, url: p.fullurl, extract: p.extract.trim() });
      }
      if (results.length > 0) break; // wynik po polsku wystarcza; angielski tylko jako zapas
    } catch {
      // brak sieci lub blokada — odpowiedź powstanie bez wyników
    }
  }
  return results.slice(0, limit);
}

export function buildSearchContext(results: WikiResult[]): string {
  if (results.length === 0) return "";
  const body = results.map((r, i) => `${i + 1}. ${r.title} (${r.url})\n${r.extract}`).join("\n\n");
  return `[WYNIKI WYSZUKIWANIA — Wikipedia]\nUżyj tych fragmentów, jeśli pomagają w odpowiedzi, i odwołaj się do nich. Nie wymyślaj informacji, których tu nie ma.\n\n${body}`;
}
