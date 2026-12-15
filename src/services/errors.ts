export class ProviderApiError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "ProviderApiError";
    this.status = status;
  }
}

// 0 = brak połączenia z dostawcą (sieć/CORS) — model wraca do kaskady po czasie.
const TEMPORARY_STATUSES = new Set([0, 429, 502, 503, 529]);
const UNAVAILABLE_STATUSES = new Set([402, 404, 410]);
const TEMPORARY_RE =
  /\brate[ _-]?limit|too many requests|\boverloaded\b|temporarily unavailable|provider returned error|chwilowo przeciążon/i;
const QUOTA_RE =
  /\bquota\b|resource[_ ]exhausted|insufficient[_ ](quota|credits?|balance)|credit balance|billing|(daily|monthly|usage|spending) limit|przekroczono limit/i;
const MISSING_MODEL_RE =
  /model\b.{0,80}(not found|does not exist|not available|decommissioned|deprecated)|nie został znaleziony/i;

/** Po jakim czasie model z chwilowym limitem znów wraca do kaskady. */
export const TEMPORARY_COOLDOWN_MS = 10 * 60 * 1000;

export type FailureKind = "temporary" | "unavailable" | null;

export function classifyProviderError(err: unknown): FailureKind {
  if (!(err instanceof Error)) return null;
  const status = err instanceof ProviderApiError ? err.status : undefined;
  if (QUOTA_RE.test(err.message) || MISSING_MODEL_RE.test(err.message)) return "unavailable";
  if (status !== undefined && UNAVAILABLE_STATUSES.has(status)) return "unavailable";
  if (status !== undefined && TEMPORARY_STATUSES.has(status)) return "temporary";
  if (TEMPORARY_RE.test(err.message)) return "temporary";
  return null;
}

interface ParsedErrorJson {
  error?:
    | string
    | {
        message?: string;
        status?: string;
        metadata?: { raw?: string; provider_name?: string };
      };
  message?: string;
  detail?: string;
}

function tryExtractJsonMessage(raw: string): {
  text: string;
  metadataRaw: string;
  providerName: string;
} | null {
  const trimmed = raw.trim();
  const braceIdx = trimmed.indexOf("{");
  if (braceIdx < 0) return null;
  const candidate = trimmed.slice(braceIdx);
  try {
    const parsed = JSON.parse(candidate) as ParsedErrorJson;
    const errObj = typeof parsed.error === "object" && parsed.error !== null ? parsed.error : null;
    const text =
      (typeof parsed.error === "string" ? parsed.error : errObj?.message) ||
      parsed.message ||
      parsed.detail ||
      "";
    const metadataRaw = typeof errObj?.metadata?.raw === "string" ? errObj.metadata.raw : "";
    const providerName =
      typeof errObj?.metadata?.provider_name === "string" ? errObj.metadata.provider_name : "";
    if (!text && !metadataRaw) return null;
    return { text, metadataRaw, providerName };
  } catch {
    return null;
  }
}

export function formatProviderErrorMessage(rawMessage: string, status?: number): string {
  const raw = rawMessage.trim();
  if (!raw) return status ? `Błąd dostawcy (HTTP ${status})` : "Nieznany błąd dostawcy.";

  let text = raw;
  let providerPrefix = "";
  const extracted = tryExtractJsonMessage(raw);
  if (extracted) {
    if (extracted.metadataRaw) {
      const nested = tryExtractJsonMessage(extracted.metadataRaw);
      const inner = nested?.text || extracted.metadataRaw;
      if (inner && !/^provider returned error$/i.test(inner.trim())) {
        text = inner;
        if (extracted.providerName) providerPrefix = `${extracted.providerName}: `;
      } else {
        text = extracted.text || inner;
      }
    } else if (extracted.text) {
      text = extracted.text;
    }
  }

  if (/exceeded your current quota|quota exceeded|\bRESOURCE_EXHAUSTED\b/i.test(text)) {
    return "Przekroczono limit zapytań lub kwotę (quota) dla tego modelu.";
  }
  if (/is not found for API version|not supported for generateContent|does not exist/i.test(text)) {
    return "Model nie został znaleziony w API dostawcy (model not found).";
  }
  if (/^provider returned error$/i.test(text.trim())) {
    return providerPrefix
      ? `${providerPrefix}chwilowy błąd dostawcy (Provider returned error).`
      : "Dostawca OpenRouter zwrócił błąd tymczasowy (Provider returned error).";
  }

  let cleaned = text
    .replace(/\s*\* Quota exceeded for metric:[\s\S]*$/i, "")
    .replace(/\s*For more information on this error, head to:\s*\S+/gi, "")
    .replace(/\s*To monitor your current usage, head to:\s*\S+/gi, "")
    .replace(/\s*Call ListModels to see[\s\S]*$/i, "")
    .replace(/\s*Please retry in [\d.]+s\.?/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) {
    return status ? `Błąd dostawcy (HTTP ${status})` : "Nieznany błąd dostawcy.";
  }

  const full = `${providerPrefix}${cleaned}`;
  return full.length > 220 ? `${full.slice(0, 217)}…` : full;
}
