/** Wybór wyglądu: "v2" (nowy, domyślny) albo "classic" (poprzedni). Stan trzymany w localStorage. */
export type UiVersion = "v2" | "classic";
export const UI_VERSION_KEY = "kaskada_ui_v1";

export function readUiVersion(storage: Pick<Storage, "getItem"> | null): UiVersion {
  try {
    return storage?.getItem(UI_VERSION_KEY) === "classic" ? "classic" : "v2";
  } catch {
    return "v2";
  }
}

export function applyUiVersion(version: UiVersion, root: HTMLElement = document.documentElement): void {
  root.dataset.ui = version;
}

export function saveUiVersion(version: UiVersion): void {
  try {
    localStorage.setItem(UI_VERSION_KEY, version);
  } catch {
    // tryb prywatny — zmiana działa do końca sesji
  }
  applyUiVersion(version);
}
