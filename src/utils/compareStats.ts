/** Statystyki porównań: ile razy model był w porównaniu i ile razy wybrano jego odpowiedź. Tylko lokalnie. */
const KEY = "kaskada_compare_stats_v1";

export interface CompareStat {
  model: string;
  shown: number;
  wins: number;
}

type Store = Record<string, { shown: number; wins: number }>;
const PICKS_KEY = "kaskada_compare_picks_v1";

function load(): Store {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "{}");
    return p && typeof p === "object" && !Array.isArray(p) ? (p as Store) : {};
  } catch {
    return {};
  }
}

/**
 * Zapisuje wybór zwycięzcy dla jednego porównania (msgId). Zmiana decyzji przenosi wygraną, a „shown" liczymy raz.
 * Zwraca nowy stan (do testów).
 */
export function applyPick(store: Store, picks: Record<string, string>, msgId: string, shown: string[], winner: string): void {
  const prev = picks[msgId];
  if (prev === winner) return;
  if (prev === undefined) {
    for (const m of new Set(shown)) {
      store[m] = store[m] ?? { shown: 0, wins: 0 };
      store[m].shown++;
    }
  } else if (store[prev]) {
    store[prev].wins = Math.max(0, store[prev].wins - 1);
  }
  store[winner] = store[winner] ?? { shown: 1, wins: 0 };
  store[winner].wins++;
  picks[msgId] = winner;
}

export function recordComparisonPick(msgId: string, shownModels: string[], winner: string): void {
  try {
    const store = load();
    const picks = JSON.parse(localStorage.getItem(PICKS_KEY) || "{}") as Record<string, string>;
    applyPick(store, picks, msgId, shownModels, winner);
    const keys = Object.keys(picks);
    if (keys.length > 500) keys.slice(0, keys.length - 500).forEach((k) => delete picks[k]);
    localStorage.setItem(KEY, JSON.stringify(store));
    localStorage.setItem(PICKS_KEY, JSON.stringify(picks));
  } catch {
    // ignore
  }
}

export function loadCompareStats(): CompareStat[] {
  return Object.entries(load())
    .map(([model, v]) => ({ model, shown: v.shown, wins: v.wins }))
    .filter((x) => x.shown > 0)
    .sort((a, b) => b.wins / b.shown - a.wins / a.shown || b.shown - a.shown);
}
