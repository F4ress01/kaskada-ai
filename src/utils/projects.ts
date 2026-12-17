import { addTombstone, touchExtras } from "./extras";
/**
 * Projekt = grupa rozmów + własna instrukcja i (opcjonalnie) repozytorium.
 * Dodatkowe ustawienia trzymamy lokalnie obok grup, żeby nie zmieniać schematu danych w chmurze.
 */
const KEY = "kaskada_projects_v1";

export interface ProjectSettings {
  instructions: string;
  repo: string;
  at?: number;
}

type Store = Record<string, ProjectSettings>;

function read(): Store {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || "{}");
    return parsed && typeof parsed === "object" ? (parsed as Store) : {};
  } catch {
    return {};
  }
}

export function getProject(groupId: string): ProjectSettings {
  const p = groupId ? read()[groupId] : undefined;
  return { instructions: p?.instructions ?? "", repo: p?.repo ?? "" };
}

export function saveProject(groupId: string, settings: ProjectSettings): void {
  if (!groupId) return;
  try {
    const all = read();
    const clean = { instructions: settings.instructions.trim().slice(0, 4000), repo: settings.repo.trim().slice(0, 140), at: Date.now() };
    if (!clean.instructions && !clean.repo) { delete all[groupId]; addTombstone(`p:${groupId}`); }
    else all[groupId] = clean;
    localStorage.setItem(KEY, JSON.stringify(all));
    touchExtras();
  } catch {
    // brak miejsca w storage — ustawienia projektu nie zostaną zapisane
  }
}

export function removeProject(groupId: string): void {
  try {
    const all = read();
    delete all[groupId];
    addTombstone(`p:${groupId}`);
    localStorage.setItem(KEY, JSON.stringify(all));
    touchExtras();
  } catch {
    // ignore
  }
}
