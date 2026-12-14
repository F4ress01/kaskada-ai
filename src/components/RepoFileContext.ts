import { createContext } from "react";

/** Dodaje plik z repozytorium do następnej wiadomości. Zwraca komunikat błędu albo null. */
export const RepoFileContext = createContext<((path: string, content: string) => string | null) | null>(null);
