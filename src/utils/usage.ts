import { touchExtras } from "./extras";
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

/** Dziennik pojedynczych odpowiedzi — podstawa zestawienia dziennego i według modeli. */
const USAGE_LOG_STORAGE = "kaskada_usage_log_v1";
const MAX_LOG_ENTRIES = 3000;

export interface UsageLogEntry {
  at: number;
  model: string;
  usd: number | null;
  tokens: number | null;
}

export function loadUsageLog(): UsageLogEntry[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(USAGE_LOG_STORAGE) || "[]");
    return Array.isArray(parsed) ? (parsed as UsageLogEntry[]) : [];
  } catch {
    return [];
  }
}

export function appendUsageLog(entry: UsageLogEntry): void {
  try {
    const log = [...loadUsageLog(), entry].slice(-MAX_LOG_ENTRIES);
    localStorage.setItem(USAGE_LOG_STORAGE, JSON.stringify(log));
    touchExtras();
  } catch {
    // ignore
  }
}

export interface ModelUsageRow {
  model: string;
  responses: number;
  tokens: number;
  usd: number;
  unpriced: number;
}

/** Zestawienie wpisów z dziennika od podanego momentu, pogrupowane według modelu (najdroższe pierwsze). */
export function summarizeLog(log: UsageLogEntry[], since: number): { rows: ModelUsageRow[]; usd: number; responses: number } {
  const byModel = new Map<string, ModelUsageRow>();
  for (const e of log) {
    if (e.at < since) continue;
    const row = byModel.get(e.model) ?? { model: e.model, responses: 0, tokens: 0, usd: 0, unpriced: 0 };
    row.responses += 1;
    row.tokens += e.tokens ?? 0;
    row.usd += e.usd ?? 0;
    if (e.usd === null) row.unpriced += 1;
    byModel.set(e.model, row);
  }
  const rows = [...byModel.values()].sort((a, b) => b.usd - a.usd || b.responses - a.responses);
  return { rows, usd: rows.reduce((s, r) => s + r.usd, 0), responses: rows.reduce((s, r) => s + r.responses, 0) };
}

export function startOfToday(now = new Date()): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

export function startOfMonth(now = new Date()): number {
  return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
}
