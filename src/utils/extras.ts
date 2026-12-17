/**
 * Dane „robocze" trzymane lokalnie (projekty, pamięć, dziennik kosztów) synchronizowane z kontem jako jeden
 * zaszyfrowany dokument. Strategia: wygrywa nowszy zapis (znacznik czasu zmiany lokalnej vs. chmurowej).
 */
const TS_KEY = "kaskada_extras_ts_v1";
const KEYS = { projects: "kaskada_projects_v1", memory: "kaskada_memory_v1", usageLog: "kaskada_usage_log_v1" } as const;
export const EXTRAS_EVENT = "kaskada:extras-changed";
export const MAX_EXTRAS_CHARS = 380_000;

export interface ExtrasPayload {
  projects: unknown;
  memory: unknown;
  usageLog: unknown;
}

export function getExtrasTs(): number {
  try {
    return Number(localStorage.getItem(TS_KEY)) || 0;
  } catch {
    return 0;
  }
}

export function setExtrasTs(ts: number): void {
  try {
    localStorage.setItem(TS_KEY, String(ts));
  } catch {
    // ignore
  }
}

/** Wywoływane po każdej lokalnej zmianie projektów / pamięci / kosztów. */
export function touchExtras(): void {
  setExtrasTs(Date.now());
  try {
    window.dispatchEvent(new Event(EXTRAS_EVENT));
  } catch {
    // brak window (testy)
  }
}

function readJson(key: string, fallback: unknown): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function collectExtras(): string {
  const payload: ExtrasPayload = {
    projects: readJson(KEYS.projects, {}),
    memory: readJson(KEYS.memory, []),
    usageLog: readJson(KEYS.usageLog, []),
  };
  let json = JSON.stringify(payload);
  if (json.length > MAX_EXTRAS_CHARS && Array.isArray(payload.usageLog)) {
    payload.usageLog = payload.usageLog.slice(-Math.max(0, Math.floor(payload.usageLog.length / 4)));
    json = JSON.stringify(payload);
  }
  return json.length > MAX_EXTRAS_CHARS ? JSON.stringify({ ...payload, usageLog: [] }) : json;
}

export function applyExtras(json: string, ts: number): boolean {
  try {
    const p = JSON.parse(json) as Partial<ExtrasPayload>;
    if (p.projects && typeof p.projects === "object" && !Array.isArray(p.projects)) localStorage.setItem(KEYS.projects, JSON.stringify(p.projects));
    if (Array.isArray(p.memory)) localStorage.setItem(KEYS.memory, JSON.stringify(p.memory));
    if (Array.isArray(p.usageLog)) localStorage.setItem(KEYS.usageLog, JSON.stringify(p.usageLog));
    setExtrasTs(ts);
    return true;
  } catch {
    return false;
  }
}

/** Co zrobić po pobraniu stanu z chmury: nadpisać lokalne, wysłać lokalne albo nic. */
export function decideExtrasSync(localTs: number, cloudTs: number | null): "pull" | "push" | "none" {
  if (cloudTs === null) return localTs > 0 ? "push" : "none";
  if (cloudTs > localTs) return "pull";
  if (localTs > cloudTs) return "push";
  return "none";
}
