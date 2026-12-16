export function normalizeApiBaseUrl(raw?: string): string {
  const trimmed = (raw ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("/")) {
    return trimmed;
  }
  return "";
}

export function getConfiguredApiBaseUrl(): string {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  return normalizeApiBaseUrl(env?.VITE_API_BASE_URL);
}

export function buildApiUrl(path: string, baseOverride?: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const base = baseOverride !== undefined ? normalizeApiBaseUrl(baseOverride) : getConfiguredApiBaseUrl();
  return `${base}${normalizedPath}`;
}

const STATIC_HOST_SUFFIXES = [".github.io", ".pages.dev", ".netlify.app", ".vercel.app"];

/**
 * Czy warto pytać backend (/api/health). Na hostingu statycznym (np. GitHub Pages) serwera tej samej domeny
 * nie ma, więc zapytanie kończyłoby się tylko błędem 404 — pomijamy je, chyba że ustawiono VITE_API_BASE_URL.
 */
export function shouldProbeBackend(hostname: string = typeof location === "undefined" ? "" : location.hostname): boolean {
  if (getConfiguredApiBaseUrl() !== "") return true;
  const host = hostname.toLowerCase();
  return !STATIC_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}
