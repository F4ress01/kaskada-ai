import { useCallback, useEffect, useState } from "react";
import {
  fetchRepoTree,
  getStoredGitHubToken,
  subscribeGitHubTokenChange,
} from "../services/githubService";

/** Aktywne repozytorium czatu i lista jego plików. */
export function useGitHubRepo() {
  const [selectedGithubRepo, setSelectedGithubRepo] = useState<string>(
    () => localStorage.getItem("kaskada_active_github_repo") || ""
  );
  const [githubToken, setGithubToken] = useState<string>(() => getStoredGitHubToken());
  const [repoFilesList, setRepoFilesList] = useState<string[]>([]);
  const [repoFilesPickerOpen, setRepoFilesPickerOpen] = useState(false);
  const [repoFilesFilter, setRepoFilesFilter] = useState("");
  const [loadingRepoFile, setLoadingRepoFile] = useState(false);
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  const refreshRepoTree = useCallback(() => {
    setRefreshTrigger((n) => n + 1);
  }, []);

  useEffect(() => {
    return subscribeGitHubTokenChange(() => {
      setGithubToken(getStoredGitHubToken());
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (githubToken && selectedGithubRepo) {
      const parts = selectedGithubRepo.split("/");
      if (parts.length === 2) {
        fetchRepoTree(githubToken, parts[0], parts[1])
          .then((tree) => {
            if (!cancelled) setRepoFilesList(tree);
          })
          .catch(() => {
            if (!cancelled) setRepoFilesList([]);
          });
      } else {
        setRepoFilesList([]);
      }
    } else {
      setRepoFilesList([]);
    }
    return () => {
      cancelled = true;
    };
  }, [selectedGithubRepo, githubToken, refreshTrigger]);

  return {
    selectedGithubRepo,
    setSelectedGithubRepo,
    repoFilesList,
    setRepoFilesList,
    repoFilesPickerOpen,
    setRepoFilesPickerOpen,
    repoFilesFilter,
    setRepoFilesFilter,
    loadingRepoFile,
    setLoadingRepoFile,
    refreshRepoTree,
  };
}
