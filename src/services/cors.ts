function normalizeOriginEntry(entry: string): string {
  const trimmed = entry.trim().replace(/\/+$/, "");
  if (!trimmed || trimmed === "*") return trimmed;
  try {
    return new URL(trimmed).origin;
  } catch {
    return trimmed;
  }
}

export function parseAllowedOrigins(raw?: string): string[] {
  return (raw ?? "")
    .split(",")
    .map(normalizeOriginEntry)
    .filter(Boolean);
}

export function isOriginAllowed(
  origin: string | undefined,
  allowedOrigins: string[],
  appUrl?: string
): boolean {
  if (!origin) return true;
  const normalizedOrigin = normalizeOriginEntry(origin);
  if (!normalizedOrigin) return true;

  if (allowedOrigins.includes("*")) {
    return true;
  }

  if (allowedOrigins.length > 0) {
    return allowedOrigins.includes(normalizedOrigin);
  }

  try {
    const parsed = new URL(normalizedOrigin);
    if (parsed.protocol === "https:" && /\.github\.io$/i.test(parsed.hostname)) {
      return true;
    }
    if (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return true;
    }
  } catch {
    return false;
  }

  if (appUrl) {
    try {
      if (normalizedOrigin === new URL(appUrl).origin) {
        return true;
      }
    } catch {
      // Ignore malformed APP_URL
    }
  }

  return false;
}
