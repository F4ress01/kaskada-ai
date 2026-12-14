/** Miesięczny licznik kosztów, zapisywany tylko w tej przeglądarce. */
const USAGE_STORAGE = "cascade_ts_usage_v1";

export interface MonthUsage {
  usd: number;
  tokens: number;
  responses: number;
  unpriced: number;
}

export type UsageLedger = Record<string, MonthUsage>;

export function monthKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function addUsage(ledger: UsageLedger, usd: number | null, tokens: number | null, key = monthKey()): UsageLedger {
  const prev = ledger[key] ?? { usd: 0, tokens: 0, responses: 0, unpriced: 0 };
  return {
    ...ledger,
    [key]: {
      usd: prev.usd + (usd ?? 0),
      tokens: prev.tokens + (tokens ?? 0),
      responses: prev.responses + 1,
      unpriced: prev.unpriced + (usd === null ? 1 : 0),
    },
  };
}

export function loadUsage(): UsageLedger {
  try {
    return JSON.parse(localStorage.getItem(USAGE_STORAGE) || "{}") as UsageLedger;
  } catch {
    return {};
  }
}

export function saveUsage(ledger: UsageLedger): void {
  localStorage.setItem(USAGE_STORAGE, JSON.stringify(ledger));
}
