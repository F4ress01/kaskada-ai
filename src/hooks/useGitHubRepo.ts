import { useCallback, useEffect, useState } from "react";
import type { GitHubAutoActionState } from "../components/RepoFileContext";
import {
  fetchRepoTree,
  getStoredGitHubToken,
  subscribeGitHubTokenChange,
} from "../services/githubService";
import {
  loadActiveGithubRepo,
  loadGithubAutoApprove,
  saveGithubAutoApprove,
} from "../utils/storage";

/** Aktywne repozytorium czatu, lista jego plików oraz stałe pozwolenie AI na GitHub. */
export function useGitHubRepo() {
  const [selectedGithubRepo, setSelectedGithubRepo] = useState<string>(
    () => loadActiveGithubRepo()
  );
  const [githubToken, setGithubToken] = useState<string>(() => getStoredGitHubToken());
  const [repoFilesList, setRepoFilesList] = useState<string[]>([]);
  const [repoFilesPickerOpen, setRepoFilesPickerOpen] = useState(false);
  const [repoFilesFilter, setRepoFilesFilter] = useState("");
  const [loadingRepoFile, setLoadingRepoFile] = useState(false);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [githubAutoApprove, setGithubAutoApproveState] = useState<boolean>(
    () => loadGithubAutoApprove()
  );
  const [githubActionStates, setGithubActionStates] = useState<
    Record<string, GitHubAutoActionState>
  >({});

  const setGithubAutoApprove = useCallback((enabled: boolean) => {
    setGithubAutoApproveState(enabled);
    saveGithubAutoApprove(enabled);
  }, []);

  const setGithubActionState = useCallback(
    (key: string, state: GitHubAutoActionState) => {
      setGithubActionStates((prev) => ({ ...prev, [key]: state }));
    },
    []
  );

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
    githubConnected: Boolean(githubToken),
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
    githubAutoApprove,
    setGithubAutoApprove,
    githubActionStates,
    setGithubActionState,
  };
}
