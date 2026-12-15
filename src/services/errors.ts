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
const TEMPORARY_RE = /\brate[ _-]?limit|too many requests|\boverloaded\b|temporarily unavailable/i;
const QUOTA_RE =
  /\bquota\b|resource[_ ]exhausted|insufficient[_ ](quota|credits?|balance)|credit balance|billing|(daily|monthly|usage|spending) limit/i;
const MISSING_MODEL_RE = /model\b.{0,80}(not found|does not exist|not available|decommissioned|deprecated)/i;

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
