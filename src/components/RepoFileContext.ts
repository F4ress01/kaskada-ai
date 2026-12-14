import { createContext } from "react";

export interface RepoFileContextValue {
  /** Dodaje plik z repozytorium do następnej wiadomości. Zwraca komunikat błędu albo null. */
  addRepoFileAttachment: (path: string, content: string) => string | null;
  /** Odświeża listę plików aktywnego repozytorium po zapisie/gałęzi. */
  refreshRepoTree: () => void;
  /** Jednym kliknięciem dołącza wczytany plik z GitHuba i wysyła go do AI. */
  sendRepoFileToAi: (path: string, content: string) => string | null;
}

export const RepoFileContext = createContext<RepoFileContextValue | null>(null);
