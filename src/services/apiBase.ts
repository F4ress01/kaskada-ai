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

export function isStaticPagesHostWithoutApi(hostname: string, apiBase: string): boolean {
  return !apiBase && /\.github\.io$/i.test(hostname);
}
