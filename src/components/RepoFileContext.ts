import { createContext } from "react";
import type { CommitPreview, GitHubActionResult } from "../services/githubService";

export interface GitHubAutoActionState {
  status: "running" | "done" | "error";
  result?: GitHubActionResult;
  preview?: CommitPreview;
  error?: string;
}

export interface RepoFileContextValue {
  /** Dodaje plik z repozytorium do następnej wiadomości. Zwraca komunikat błędu albo null. */
  addRepoFileAttachment: (path: string, content: string) => string | null;
  /** Odświeża listę plików aktywnego repozytorium po zapisie/gałęzi. */
  refreshRepoTree: () => void;
  /** Jednym kliknięciem dołącza wczytany plik z GitHuba i wysyła go do AI. */
  sendRepoFileToAi: (path: string, content: string) => string | null;
  /** Czy AI może automatycznie wykonywać akcje GitHub (odczyt, zapis, gałęzie, PR) bez pytania. */
  githubAutoApprove: boolean;
  /** Włącza lub wyłącza stałe pozwolenie na automatyczne operacje GitHub. */
  setGithubAutoApprove: (enabled: boolean) => void;
  /** Stan automatycznie wykonywanych akcji GitHub powiązany z kluczem bloku. */
  githubActionStates: Record<string, GitHubAutoActionState>;
}

export const RepoFileContext = createContext<RepoFileContextValue | null>(null);
