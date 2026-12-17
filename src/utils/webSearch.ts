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
