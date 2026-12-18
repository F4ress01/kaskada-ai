import { touchExtras } from "./extras";
/** Gałąź rozmowy zapamiętuje, z której rozmowy powstała (id gałęzi → id rodzica). */
const KEY = "kaskada_branches_v1";

export function loadBranches(): Record<string, string> {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "{}");
    return p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function setParent(branchId: string, parentId: string): void {
  try {
    const all = loadBranches();
    all[branchId] = parentId;
    localStorage.setItem(KEY, JSON.stringify(all));
    touchExtras();
  } catch {
    // ignore
  }
}

export function getParent(branchId: string): string | undefined {
  return loadBranches()[branchId];
}

export interface TreeRow<T> {
  thread: T;
  depth: number;
}

/** Ustawia gałęzie bezpośrednio pod rozmową źródłową (jeśli jest w tej samej liście); reszta zostaje w kolejności. */
export function orderWithBranches<T extends { id: string }>(threads: T[], parents: Record<string, string>): TreeRow<T>[] {
  const ids = new Set(threads.map((t) => t.id));
  const children = new Map<string, T[]>();
  const roots: T[] = [];
  for (const t of threads) {
    const p = parents[t.id];
    if (p && p !== t.id && ids.has(p)) {
      const list = children.get(p) ?? [];
      list.push(t);
      children.set(p, list);
    } else roots.push(t);
  }
  const out: TreeRow<T>[] = [];
  const seen = new Set<string>();
  const walk = (t: T, depth: number) => {
    if (seen.has(t.id)) return;
    seen.add(t.id);
    out.push({ thread: t, depth });
    for (const c of children.get(t.id) ?? []) walk(c, Math.min(depth + 1, 3));
  };
  roots.forEach((r) => walk(r, 0));
  // cykle w danych (A→B→A) nie mogą zgubić rozmów
  threads.forEach((t) => walk(t, 0));
  return out;
}
