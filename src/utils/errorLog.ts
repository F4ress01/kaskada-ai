/**
 * Lokalny dziennik błędów przeglądarki (bez wysyłania na zewnątrz): ostatnie błędy zapisane w localStorage,
 * do podejrzenia i skopiowania w ustawieniach przy zgłaszaniu problemu. Treść jest przycinana, a adresy URL z zapytaniem
 * i ciągi wyglądające na klucze API są maskowane.
 */
const KEY = "kaskada_error_log_v1";
const MAX = 30;

export interface ErrorEntry {
  at: number;
  message: string;
  stack?: string;
  source: "error" | "promise";
}

export function maskSecrets(text: string): string {
  return text
    .replace(/(sk-[A-Za-z0-9_-]{6})[A-Za-z0-9_-]+/g, "$1…")
    .replace(/(AIza[0-9A-Za-z_-]{4})[0-9A-Za-z_-]+/g, "$1…")
    .replace(/(gh[pousr]_[A-Za-z0-9]{4})[A-Za-z0-9]+/g, "$1…")
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{8,}/gi, "$1…")
    .replace(/(https?:\/\/[^\s?#"')]+)\?[^\s"')]+/g, "$1?…");
}

export function loadErrors(): ErrorEntry[] {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(p) ? (p as ErrorEntry[]) : [];
  } catch {
    return [];
  }
}

export function recordError(source: ErrorEntry["source"], err: unknown): void {
  try {
    const e = err instanceof Error ? err : new Error(typeof err === "string" ? err : JSON.stringify(err));
    const entry: ErrorEntry = {
      at: Date.now(),
      source,
      message: maskSecrets(String(e.message)).slice(0, 300),
      stack: e.stack ? maskSecrets(e.stack).split("\n").slice(0, 6).join("\n").slice(0, 800) : undefined,
    };
    const list = loadErrors();
    const last = list[list.length - 1];
    if (last && last.message === entry.message && entry.at - last.at < 2000) return; // te same błędy w pętli
    list.push(entry);
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)));
  } catch {
    // dziennik nie może sam powodować błędów
  }
}

export function clearErrors(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

export function formatErrorReport(list: ErrorEntry[], userAgent = ""): string {
  const lines = list.map((e) => `[${new Date(e.at).toISOString()}] (${e.source}) ${e.message}${e.stack ? `\n${e.stack}` : ""}`);
  return `Kaskada AI — raport błędów${userAgent ? `\n${userAgent}` : ""}\n\n${lines.join("\n\n") || "(brak błędów)"}`;
}

let installed = false;
export function installErrorReporting(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (ev) => recordError("error", ev.error ?? ev.message));
  window.addEventListener("unhandledrejection", (ev) => recordError("promise", ev.reason));
}
