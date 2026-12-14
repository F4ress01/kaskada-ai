import { useEffect,useState } from "react";
import { fetchRepoTree,getStoredGitHubToken } from "../services/githubService";

/** Aktywne repozytorium czatu i lista jego plików. */
export function useGitHubRepo() {
  const [selectedGithubRepo, setSelectedGithubRepo] = useState<string>(
    () => localStorage.getItem("kaskada_active_github_repo") || ""
  );
  const [repoFilesList, setRepoFilesList] = useState<string[]>([]);
  const [repoFilesPickerOpen, setRepoFilesPickerOpen] = useState(false);
  const [repoFilesFilter, setRepoFilesFilter] = useState("");
  const [loadingRepoFile, setLoadingRepoFile] = useState(false);

  useEffect(() => {
    const token = getStoredGitHubToken();
    if (token && selectedGithubRepo) {
      const parts = selectedGithubRepo.split("/");
      if (parts.length === 2) {
        fetchRepoTree(token, parts[0], parts[1])
          .then((tree) => {
            if (tree.length > 0) setRepoFilesList(tree);
          })
          .catch(() => {});
      }
    } else {
      setRepoFilesList([]);
    }
  }, [selectedGithubRepo]);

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
  };
}
