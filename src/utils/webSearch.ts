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

/** DuckDuckGo Instant Answer: krótkie streszczenie i powiązane tematy (darmowe, bez klucza, z CORS). */
export function parseDuckDuckGo(json: unknown, limit = 3): WikiResult[] {
  const out: WikiResult[] = [];
  const j = json as { AbstractText?: string; AbstractURL?: string; Heading?: string; RelatedTopics?: unknown[] } | null;
  if (!j || typeof j !== "object") return out;
  if (j.AbstractText && j.AbstractURL) out.push({ title: j.Heading || "DuckDuckGo", url: j.AbstractURL, extract: j.AbstractText.slice(0, 700) });
  const walk = (items: unknown[]) => {
    for (const it of items) {
      const t = it as { Text?: string; FirstURL?: string; Topics?: unknown[] };
      if (t.Topics) walk(t.Topics);
      else if (t.Text && t.FirstURL) out.push({ title: t.Text.split(" - ")[0].slice(0, 80), url: t.FirstURL, extract: t.Text.slice(0, 400) });
    }
  };
  if (Array.isArray(j.RelatedTopics)) walk(j.RelatedTopics);
  return out.slice(0, limit);
}

export async function searchDuckDuckGo(query: string, signal?: AbortSignal, limit = 3): Promise<WikiResult[]> {
  const q = query.replace(/\s+/g, " ").trim().slice(0, 200);
  if (!q) return [];
  try {
    const params = new URLSearchParams({ q, format: "json", no_html: "1", skip_disambig: "1", t: "kaskada" });
    const res = await fetch(`https://api.duckduckgo.com/?${params}`, {
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    return parseDuckDuckGo(await res.json(), limit);
  } catch {
    return [];
  }
}

/** Łączy Wikipedię i DuckDuckGo (równolegle), bez powtórzeń adresów. */
export async function searchFree(query: string, signal?: AbortSignal): Promise<WikiResult[]> {
  const [wiki, ddg] = await Promise.all([searchWikipedia(query, signal, 3), searchDuckDuckGo(query, signal, 3)]);
  const seen = new Set<string>();
  const merged: WikiResult[] = [];
  for (const r of [...wiki, ...ddg]) {
    if (seen.has(r.url)) continue;
    seen.add(r.url);
    merged.push(r);
  }
  return merged.slice(0, 5);
}

export function buildSearchContext(results: WikiResult[]): string {
  if (results.length === 0) return "";
  const body = results.map((r, i) => `${i + 1}. ${r.title} (${r.url})\n${r.extract}`).join("\n\n");
  return `[WYNIKI WYSZUKIWANIA — Wikipedia i DuckDuckGo]\nUżyj tych fragmentów, jeśli pomagają w odpowiedzi, i odwołaj się do nich. Nie wymyślaj informacji, których tu nie ma.\n\n${body}`;
}
