import { useSyncExternalStore } from "react";

/** Wybór wyglądu: "new" (nowy, domyślny) albo "classic" (poprzedni). Stan trzymany w localStorage. */
export type UiVersion = "new" | "classic";
export const UI_VERSION_KEY = "kaskada_ui_v1";

export function readUiVersion(storage: Pick<Storage, "getItem"> | null): UiVersion {
  try {
    return storage?.getItem(UI_VERSION_KEY) === "classic" ? "classic" : "new";
  } catch {
    return "new";
  }
}

let current: UiVersion = "new";
const listeners = new Set<() => void>();

export function applyUiVersion(version: UiVersion, root: HTMLElement = document.documentElement): void {
  current = version;
  root.dataset.ui = version;
  listeners.forEach((l) => l());
}

export function saveUiVersion(version: UiVersion): void {
  try {
    localStorage.setItem(UI_VERSION_KEY, version);
  } catch {
    // tryb prywatny — zmiana działa do końca sesji
  }
  applyUiVersion(version);
}

export function useUiVersion(): UiVersion {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
    () => "new"
  );
}
