import {
  DEVICE_KEY_STORAGE_NAME,
  openLocal,
  sealLocal,
  SENSITIVE_LOCAL_KEYS,
} from "./crypto";

/** Kopia zapasowa danych aplikacji z localStorage (rozmowy, grupy, modele, ustawienia). */
const OWNED_KEY = /^(cascade|kaskada)_/;
const SECRET_KEYS = new Set([
  "cascade_ts_api_keys_v2",
  "kaskada_github_token",
  "kaskada_github_accounts_v1",
]);
const NEVER_EXPORT = new Set(["cascade_data_owner_v1", DEVICE_KEY_STORAGE_NAME]);
const FORMAT = "kaskada-backup";

export interface BackupFile {
  format: typeof FORMAT;
  version: 1;
  exportedAt: string;
  includesSecrets: boolean;
  data: Record<string, string>;
}

export function createBackup(storage: Storage, includeSecrets: boolean, now = new Date()): BackupFile {
  const data: Record<string, string> = {};
  for (const key of Object.keys(storage)) {
    if (!OWNED_KEY.test(key) || NEVER_EXPORT.has(key)) continue;
    if (!includeSecrets && SECRET_KEYS.has(key)) continue;
    const value = storage.getItem(key);
    if (value !== null) {
      data[key] = SENSITIVE_LOCAL_KEYS.has(key) ? openLocal(value, key, storage) : value;
    }
  }
  return { format: FORMAT, version: 1, exportedAt: now.toISOString(), includesSecrets: includeSecrets, data };
}

export function parseBackup(text: string): BackupFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("To nie jest plik kopii zapasowej Kaskady (niepoprawny JSON).");
  }
  const file = raw as Partial<BackupFile> | null;
  if (!file || file.format !== FORMAT || file.version !== 1 || !file.data || typeof file.data !== "object") {
    throw new Error("To nie jest plik kopii zapasowej Kaskady.");
  }
  const data: Record<string, string> = {};
  for (const [key, value] of Object.entries(file.data)) {
    if (OWNED_KEY.test(key) && !NEVER_EXPORT.has(key) && typeof value === "string") data[key] = value;
  }
  return { ...(file as BackupFile), data };
}

/** Zapisuje dane z kopii; wrażliwe wpisy szyfruje kluczem urządzenia. */
export function restoreBackup(storage: Storage, backup: BackupFile): number {
  let count = 0;
  for (const [key, value] of Object.entries(backup.data)) {
    const stored = SENSITIVE_LOCAL_KEYS.has(key) ? sealLocal(value, key, storage) : value;
    storage.setItem(key, stored);
    count++;
  }
  return count;
}

export function downloadBackup(backup: BackupFile): void {
  const blob = new Blob([JSON.stringify(backup)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `kaskada-kopia-${backup.exportedAt.slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
