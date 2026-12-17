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
