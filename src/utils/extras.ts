/**
 * Dane „robocze" trzymane lokalnie (projekty, pamięć, dziennik kosztów, warianty odpowiedzi, wersje artefaktów)
 * synchronizowane z kontem jako jeden zaszyfrowany dokument. Przy synchronizacji scalamy je element po elemencie
 * (po identyfikatorze i czasie zmiany), a usunięcia przenoszą znaczniki (tombstones), więc dwa urządzenia nie nadpisują się nawzajem.
 */
const KEYS = {
  projects: "kaskada_projects_v1",
  memory: "kaskada_memory_v1",
  usageLog: "kaskada_usage_log_v1",
  variants: "kaskada_variants_v1",
  versions: "kaskada_artifact_versions_v1",
  tomb: "kaskada_tombstones_v1",
  branches: "kaskada_branches_v1",
  templates: "kaskada_templates_v1",
} as const;
export const EXTRAS_EVENT = "kaskada:extras-changed";
export const MAX_EXTRAS_CHARS = 380_000;
const TOMB_TTL_MS = 90 * 24 * 3600 * 1000;

export interface ExtrasData {
  v: 2;
  projects: Record<string, { instructions: string; repo: string; at?: number }>;
  memory: { id: string; text: string; at: number }[];
  usageLog: { at: number; model: string; usd: number | null; tokens: number | null }[];
  variants: Record<string, { content: string; meta?: unknown }[]>;
  versions: Record<string, { at: number; code: string; label: string }[]>;
  tomb: Record<string, number>;
  branches: Record<string, string>;
  templates: Record<string, { text: string; at: number }>;
}

export function emptyExtras(): ExtrasData {
  return { v: 2, projects: {}, memory: [], usageLog: [], variants: {}, versions: {}, tomb: {}, branches: {}, templates: {} };
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Zapisuje, że element (np. "m:abc" dla pamięci, "p:grupa" dla projektu) został usunięty. */
export function addTombstone(key: string): void {
  try {
    const t = readJson<Record<string, number>>(KEYS.tomb, {});
    t[key] = Date.now();
    localStorage.setItem(KEYS.tomb, JSON.stringify(t));
  } catch {
    // ignore
  }
}

/** Wywoływane po każdej lokalnej zmianie projektów / pamięci / kosztów. */
export function touchExtras(): void {
  try {
    window.dispatchEvent(new Event(EXTRAS_EVENT));
  } catch {
    // brak window (testy)
  }
}

export function readLocalExtras(): ExtrasData {
  const d = emptyExtras();
  const projects = readJson<unknown>(KEYS.projects, {});
  if (projects && typeof projects === "object" && !Array.isArray(projects)) d.projects = projects as ExtrasData["projects"];
  const memory = readJson<unknown>(KEYS.memory, []);
  if (Array.isArray(memory)) d.memory = memory as ExtrasData["memory"];
  const usage = readJson<unknown>(KEYS.usageLog, []);
  if (Array.isArray(usage)) d.usageLog = usage as ExtrasData["usageLog"];
  const variants = readJson<unknown>(KEYS.variants, {});
  if (variants && typeof variants === "object" && !Array.isArray(variants)) d.variants = variants as ExtrasData["variants"];
  const versions = readJson<unknown>(KEYS.versions, {});
  if (versions && typeof versions === "object" && !Array.isArray(versions)) d.versions = versions as ExtrasData["versions"];
  d.tomb = readJson<Record<string, number>>(KEYS.tomb, {});
  const br = readJson<unknown>(KEYS.branches, {});
  if (br && typeof br === "object" && !Array.isArray(br)) d.branches = br as Record<string, string>;
  const tp = readJson<unknown>(KEYS.templates, {});
  if (tp && typeof tp === "object" && !Array.isArray(tp)) d.templates = tp as ExtrasData["templates"];
  return d;
}

/** Scala dwa stany: elementy po id, nowszy `at` wygrywa, usunięcie nowsze od elementu usuwa go. Czysta funkcja. */
export function mergeExtras(a: ExtrasData, b: ExtrasData, now = Date.now()): ExtrasData {
  const out = emptyExtras();

  for (const [k, ts] of Object.entries({ ...a.tomb })) out.tomb[k] = ts;
  for (const [k, ts] of Object.entries(b.tomb)) out.tomb[k] = Math.max(out.tomb[k] ?? 0, ts);
  for (const [k, ts] of Object.entries(out.tomb)) if (now - ts > TOMB_TTL_MS) delete out.tomb[k];

  const projectIds = new Set([...Object.keys(a.projects), ...Object.keys(b.projects)]);
  for (const id of projectIds) {
    const pa = a.projects[id];
    const pb = b.projects[id];
    const win = !pa ? pb : !pb ? pa : (pb.at ?? 0) > (pa.at ?? 0) ? pb : pa;
    if ((out.tomb[`p:${id}`] ?? 0) > (win.at ?? 0)) continue;
    out.projects[id] = win;
  }

  const mem = new Map<string, ExtrasData["memory"][number]>();
  for (const m of [...a.memory, ...b.memory]) {
    if (!m || typeof m.id !== "string") continue;
    if ((out.tomb[`m:${m.id}`] ?? 0) >= m.at) continue;
    const prev = mem.get(m.id);
    if (!prev || m.at > prev.at) mem.set(m.id, m);
  }
  out.memory = [...mem.values()].sort((x, y) => x.at - y.at).slice(-40);

  const seen = new Set<string>();
  const log: ExtrasData["usageLog"] = [];
  for (const e of [...a.usageLog, ...b.usageLog]) {
    const key = `${e.at}|${e.model}|${e.tokens}`;
    if (seen.has(key)) continue;
    seen.add(key);
    log.push(e);
  }
  out.usageLog = log.sort((x, y) => x.at - y.at).slice(-3000);

  for (const id of new Set([...Object.keys(a.variants), ...Object.keys(b.variants)])) {
    const seenContent = new Set<string>();
    const list: ExtrasData["variants"][string] = [];
    for (const v of [...(a.variants[id] ?? []), ...(b.variants[id] ?? [])]) {
      if (!v || seenContent.has(v.content)) continue;
      seenContent.add(v.content);
      list.push(v);
    }
    out.variants[id] = list.slice(-6);
  }

  for (const id of new Set([...Object.keys(a.versions), ...Object.keys(b.versions)])) {
    const byAt = new Map<number, ExtrasData["versions"][string][number]>();
    for (const v of [...(a.versions[id] ?? []), ...(b.versions[id] ?? [])]) if (v) byAt.set(v.at, v);
    out.versions[id] = [...byAt.values()].sort((x, y) => x.at - y.at).slice(-12);
  }
  out.branches = { ...a.branches, ...b.branches };
  for (const name of new Set([...Object.keys(a.templates), ...Object.keys(b.templates)])) {
    const ta = a.templates[name], tb = b.templates[name];
    const win = !ta ? tb : !tb ? ta : tb.at > ta.at ? tb : ta;
    if ((out.tomb[`t:${name}`] ?? 0) >= win.at) continue;
    out.templates[name] = win;
  }
  return out;
}

export function serializeExtras(d: ExtrasData): string {
  let json = JSON.stringify(d);
  if (json.length > MAX_EXTRAS_CHARS) json = JSON.stringify({ ...d, versions: {} });
  if (json.length > MAX_EXTRAS_CHARS) json = JSON.stringify({ ...d, versions: {}, variants: {} });
  if (json.length > MAX_EXTRAS_CHARS) json = JSON.stringify({ ...d, versions: {}, variants: {}, usageLog: d.usageLog.slice(-500) });
  return json;
}

/** Przyjmuje także stary format (v1: projects/memory/usageLog) i brakujące sekcje. */
export function parseExtras(json: string): ExtrasData | null {
  try {
    const p = JSON.parse(json) as Partial<ExtrasData>;
    const d = emptyExtras();
    if (p.projects && typeof p.projects === "object" && !Array.isArray(p.projects)) d.projects = p.projects;
    if (Array.isArray(p.memory)) d.memory = p.memory;
    if (Array.isArray(p.usageLog)) d.usageLog = p.usageLog;
    if (p.variants && typeof p.variants === "object") d.variants = p.variants;
    if (p.versions && typeof p.versions === "object") d.versions = p.versions;
    if (p.tomb && typeof p.tomb === "object") d.tomb = p.tomb;
    if (p.branches && typeof p.branches === "object") d.branches = p.branches;
    if (p.templates && typeof p.templates === "object") d.templates = p.templates;
    return d;
  } catch {
    return null;
  }
}

export function writeLocalExtras(d: ExtrasData): void {
  try {
    localStorage.setItem(KEYS.projects, JSON.stringify(d.projects));
    localStorage.setItem(KEYS.memory, JSON.stringify(d.memory));
    localStorage.setItem(KEYS.usageLog, JSON.stringify(d.usageLog));
    localStorage.setItem(KEYS.variants, JSON.stringify(d.variants));
    localStorage.setItem(KEYS.versions, JSON.stringify(d.versions));
    localStorage.setItem(KEYS.tomb, JSON.stringify(d.tomb));
    localStorage.setItem(KEYS.branches, JSON.stringify(d.branches));
    localStorage.setItem(KEYS.templates, JSON.stringify(d.templates));
  } catch {
    // brak miejsca — zostaje stan lokalny
  }
}

/** Pobiera stan z chmury, scala z lokalnym, zapisuje lokalnie i zwraca JSON do wysłania (albo null, gdy chmura jest już aktualna). */
export function reconcileExtras(remoteJson: string | null): string | null {
  const local = readLocalExtras();
  const remote = remoteJson ? parseExtras(remoteJson) : null;
  const merged = remote ? mergeExtras(local, remote) : mergeExtras(local, emptyExtras());
  writeLocalExtras(merged);
  const out = serializeExtras(merged);
  if (remote && JSON.stringify(mergeExtras(remote, remote)) === JSON.stringify(merged)) return null;
  return out;
}
