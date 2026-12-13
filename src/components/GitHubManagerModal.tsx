import React, { useState, useEffect } from "react";
import {
  GitBranch,
  Folder,
  FileCode,
  Plus,
  Search,
  ExternalLink,
  Save,
  X,
  Loader2,
  Lock,
  Globe,
  ArrowLeft,
  Check,
  Key,
  Github,
} from "lucide-react";
import {
  fetchRepositories,
  createRepository,
  fetchRepoContents,
  getFileContent,
  updateFileContent,
  type GitHubRepo,
  type GitHubContentItem,
} from "../services/githubService";
import { signInWithGithubPopup, formatFirebaseAuthError, auth, GithubAuthProvider } from "../firebase";

interface GitHubManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function GitHubManagerModal({ isOpen, onClose }: GitHubManagerModalProps) {
  const [token, setToken] = useState<string>(() => localStorage.getItem("kaskada_github_token") || "");
  const [inputToken, setInputToken] = useState("");
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  // Create repo state
  const [showCreate, setShowCreate] = useState(false);
  const [newRepoName, setNewRepoName] = useState("");
  const [newRepoDesc, setNewRepoDesc] = useState("");
  const [newRepoPrivate, setNewRepoPrivate] = useState(false);
  const [creating, setCreating] = useState(false);

  // Selected Repo & File browser state
  const [selectedRepo, setSelectedRepo] = useState<GitHubRepo | null>(null);
  const [currentPath, setCurrentPath] = useState<string>("");
  const [pathStack, setPathStack] = useState<{ name: string; path: string }[]>([]);
  const [contents, setContents] = useState<GitHubContentItem[]>([]);
  const [loadingContents, setLoadingContents] = useState(false);

  // File editor state
  const [activeFile, setActiveFile] = useState<GitHubContentItem | null>(null);
  const [fileContent, setFileContent] = useState("");
  const [fileSha, setFileSha] = useState("");
  const [loadingFile, setLoadingFile] = useState(false);
  const [commitMsg, setCommitMsg] = useState("");
  const [savingFile, setSavingFile] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);

  useEffect(() => {
    if (isOpen && token) {
      loadRepos(token);
    }
  }, [isOpen, token]);

  const loadRepos = async (t: string) => {
    setLoadingRepos(true);
    setError(null);
    try {
      const list = await fetchRepositories(t);
      setRepos(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Błąd pobierania repozytoriów.");
    } finally {
      setLoadingRepos(false);
    }
  };

  const handleSaveToken = (t: string) => {
    const clean = t.trim();
    setToken(clean);
    localStorage.setItem("kaskada_github_token", clean);
    if (clean) {
      loadRepos(clean);
    } else {
      setRepos([]);
    }
  };

  const handleGithubOAuthLogin = async () => {
    setError(null);
    try {
      const result = await signInWithGithubPopup();
      const credential = GithubAuthProvider.credentialFromResult(result);
      const accessToken = credential?.accessToken;
      if (accessToken) {
        handleSaveToken(accessToken);
      } else {
        setError("Zalogowano przez GitHub, ale nie uzyskano tokena OAuth. Wklej Personal Access Token z uprawnieniami repo.");
      }
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    }
  };

  const handleCreateRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !newRepoName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const created = await createRepository(token, newRepoName, newRepoDesc, newRepoPrivate);
      setRepos([created, ...repos]);
      setShowCreate(false);
      setNewRepoName("");
      setNewRepoDesc("");
      openRepo(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Błąd tworzenia repozytorium.");
    } finally {
      setCreating(false);
    }
  };

  const openRepo = async (repo: GitHubRepo) => {
    setSelectedRepo(repo);
    setCurrentPath("");
    setPathStack([]);
    setActiveFile(null);
    await loadContents(repo, "");
  };

  const loadContents = async (repo: GitHubRepo, path: string) => {
    if (!token) return;
    setLoadingContents(true);
    setError(null);
    try {
      const list = await fetchRepoContents(token, repo.owner?.login || repo.full_name.split("/")[0], repo.name, path);
      setContents(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Błąd pobierania plików.");
    } finally {
      setLoadingContents(false);
    }
  };

  const handleFolderClick = async (item: GitHubContentItem) => {
    if (!selectedRepo) return;
    const newStack = [...pathStack, { name: item.name, path: item.path }];
    setPathStack(newStack);
    setCurrentPath(item.path);
    await loadContents(selectedRepo, item.path);
  };

  const handleBreadcrumbClick = async (index: number) => {
    if (!selectedRepo) return;
    if (index === -1) {
      setPathStack([]);
      setCurrentPath("");
      await loadContents(selectedRepo, "");
    } else {
      const target = pathStack[index];
      const newStack = pathStack.slice(0, index + 1);
      setPathStack(newStack);
      setCurrentPath(target.path);
      await loadContents(selectedRepo, target.path);
    }
    setActiveFile(null);
  };

  const handleFileClick = async (item: GitHubContentItem) => {
    if (!selectedRepo || !token) return;
    setActiveFile(item);
    setLoadingFile(true);
    setSaveSuccess(false);
    setCommitMsg(`Aktualizacja ${item.name}`);
    try {
      const owner = selectedRepo.owner?.login || selectedRepo.full_name.split("/")[0];
      const res = await getFileContent(token, owner, selectedRepo.name, item.path);
      setFileContent(res.content);
      setFileSha(res.sha);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Błąd odczytu pliku.");
    } finally {
      setLoadingFile(false);
    }
  };

  const handleSaveFile = async () => {
    if (!selectedRepo || !activeFile || !token) return;
    setSavingFile(true);
    setError(null);
    try {
      const owner = selectedRepo.owner?.login || selectedRepo.full_name.split("/")[0];
      await updateFileContent(
        token,
        owner,
        selectedRepo.name,
        activeFile.path,
        fileContent,
        commitMsg,
        fileSha,
        selectedRepo.default_branch || "main"
      );
      // Refresh SHA
      const res = await getFileContent(token, owner, selectedRepo.name, activeFile.path);
      setFileSha(res.sha);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Błąd zapisu pliku.");
    } finally {
      setSavingFile(false);
    }
  };

  if (!isOpen) return null;

  const filteredRepos = repos.filter((r) =>
    r.full_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    (r.description && r.description.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-fadeIn">
      <div className="bg-[#1e1f22] border border-[#2b2d31] rounded-2xl w-full max-w-5xl h-[85vh] flex flex-col shadow-2xl overflow-hidden text-gray-200">
        
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#2b2d31] bg-[#18191c]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-purple-600/20 text-purple-400 flex items-center justify-center border border-purple-500/30">
              <Github className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-white">Menedżer Repozytoriów GitHub</h2>
              <p className="text-xs text-gray-400">Przeglądaj, twórz i edytuj kod bezpośrednio w repozytoriach</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-gray-400 hover:text-white hover:bg-white/5 transition"
            aria-label="Zamknij"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Token Setup Bar if no token */}
        {!token ? (
          <div className="p-8 flex flex-col items-center justify-center flex-1 gap-6 text-center">
            <div className="w-16 h-16 rounded-2xl bg-purple-600/10 text-purple-400 flex items-center justify-center border border-purple-500/20 mb-2">
              <Key className="w-8 h-8" />
            </div>
            <div className="max-w-md">
              <h3 className="text-xl font-bold text-white mb-2">Połącz konto GitHub</h3>
              <p className="text-sm text-gray-400 mb-6">
                Aby móc przeglądać i edytować repozytoria, połącz konto za pomocą GitHuba lub podaj Personal Access Token (PAT) z uprawnieniami <code className="text-purple-300 bg-purple-950/50 px-1.5 py-0.5 rounded">repo</code>.
              </p>
              
              <button
                onClick={handleGithubOAuthLogin}
                className="w-full mb-4 py-3 px-4 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-medium flex items-center justify-center gap-2 transition shadow-lg shadow-purple-600/20"
              >
                <Github className="w-5 h-5" />
                Połącz z GitHub przez OAuth
              </button>

              <div className="flex items-center gap-4 my-4">
                <div className="flex-1 h-px bg-gray-700" />
                <span className="text-xs text-gray-500 uppercase tracking-wider">lub wklej token</span>
                <div className="flex-1 h-px bg-gray-700" />
              </div>

              <div className="flex gap-2">
                <input
                  type="password"
                  placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                  value={inputToken}
                  onChange={(e) => setInputToken(e.target.value)}
                  className="flex-1 bg-[#141517] border border-[#2b2d31] rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-purple-500"
                />
                <button
                  onClick={() => handleSaveToken(inputToken)}
                  className="px-5 py-2.5 rounded-xl bg-[#2b2d31] hover:bg-[#35383f] text-white font-medium text-sm transition"
                >
                  Zapisz token
                </button>
              </div>
            </div>
            {error && <p className="text-xs text-red-400 mt-2">{error}</p>}
          </div>
        ) : (
          <div className="flex-1 flex overflow-hidden">
            
            {/* Sidebar / Repo List or File Tree */}
            <div className="w-80 border-r border-[#2b2d31] flex flex-col bg-[#18191c]">
              
              {/* Top controls in sidebar */}
              <div className="p-3 border-b border-[#2b2d31] flex items-center gap-2">
                {selectedRepo ? (
                  <button
                    onClick={() => {
                      setSelectedRepo(null);
                      setActiveFile(null);
                    }}
                    className="p-2 rounded-lg bg-[#2b2d31] hover:bg-[#35383f] text-gray-300 transition"
                    title="Powrót do listy repozytoriów"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                ) : null}
                <div className="relative flex-1">
                  <Search className="w-4 h-4 absolute left-3 top-2.5 text-gray-400" />
                  <input
                    type="text"
                    placeholder={selectedRepo ? "Szukaj plików..." : "Szukaj repozytoriów..."}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full bg-[#141517] border border-[#2b2d31] rounded-lg pl-9 pr-3 py-1.5 text-xs text-white focus:outline-none focus:border-purple-500"
                  />
                </div>
                {!selectedRepo && (
                  <button
                    onClick={() => setShowCreate(true)}
                    className="p-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white transition"
                    title="Utwórz nowe repozytorium"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* List Area */}
              <div className="flex-1 overflow-y-auto p-2">
                {error && (
                  <div className="p-3 mb-2 rounded-xl bg-red-950/40 border border-red-800/40 text-xs text-red-300">
                    {error}
                  </div>
                )}

                {!selectedRepo ? (
                  // Repo List
                  loadingRepos ? (
                    <div className="flex items-center justify-center py-12 text-gray-400">
                      <Loader2 className="w-6 h-6 animate-spin text-purple-500" />
                    </div>
                  ) : filteredRepos.length === 0 ? (
                    <div className="text-center py-12 text-gray-500 text-xs">Brak repozytoriów</div>
                  ) : (
                    <div className="space-y-1">
                      {filteredRepos.map((repo) => (
                        <button
                          key={repo.id}
                          onClick={() => openRepo(repo)}
                          className="w-full text-left p-3 rounded-xl hover:bg-[#2b2d31]/70 transition flex items-start gap-3 group"
                        >
                          <div className="w-8 h-8 rounded-lg bg-[#2b2d31] group-hover:bg-purple-600/20 group-hover:text-purple-400 flex items-center justify-center text-gray-400 shrink-0 transition">
                            {repo.private ? <Lock className="w-4 h-4" /> : <Globe className="w-4 h-4" />}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between">
                              <span className="text-sm font-medium text-white truncate">{repo.name}</span>
                            </div>
                            <p className="text-xs text-gray-400 truncate mt-0.5">{repo.description || "Brak opisu"}</p>
                            <div className="flex items-center gap-2 mt-1 text-[10px] text-gray-500">
                              <span className="flex items-center gap-1">
                                <GitBranch className="w-3 h-3" /> {repo.default_branch || "main"}
                              </span>
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )
                ) : (
                  // File Tree
                  <div>
                    {/* Breadcrumbs */}
                    <div className="px-2 py-1.5 text-xs text-gray-400 flex items-center gap-1 flex-wrap border-b border-[#2b2d31] mb-2 pb-2">
                      <button
                        onClick={() => handleBreadcrumbClick(-1)}
                        className="hover:text-white underline"
                      >
                        {selectedRepo.name}
                      </button>
                      {pathStack.map((p, idx) => (
                        <span key={p.path} className="flex items-center gap-1">
                          <span>/</span>
                          <button
                            onClick={() => handleBreadcrumbClick(idx)}
                            className="hover:text-white underline"
                          >
                            {p.name}
                          </button>
                        </span>
                      ))}
                    </div>

                    {loadingContents ? (
                      <div className="flex items-center justify-center py-12 text-gray-400">
                        <Loader2 className="w-5 h-5 animate-spin text-purple-500" />
                      </div>
                    ) : contents.length === 0 ? (
                      <div className="text-center py-8 text-gray-500 text-xs">Pusty katalog</div>
                    ) : (
                      <div className="space-y-0.5">
                        {contents
                          .filter((item) => item.name.toLowerCase().includes(searchQuery.toLowerCase()))
                          .map((item) => (
                            <button
                              key={item.sha}
                              onClick={() => {
                                if (item.type === "dir") handleFolderClick(item);
                                else handleFileClick(item);
                              }}
                              className={`w-full text-left px-3 py-2 rounded-lg transition flex items-center gap-2.5 text-xs ${
                                activeFile?.sha === item.sha
                                  ? "bg-purple-600/20 text-purple-300 border border-purple-500/30"
                                  : "hover:bg-[#2b2d31]/70 text-gray-300"
                              }`}
                            >
                              {item.type === "dir" ? (
                                <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                              ) : (
                                <FileCode className="w-4 h-4 text-purple-400 shrink-0" />
                              )}
                              <span className="truncate flex-1">{item.name}</span>
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Logout Token Footer */}
              <div className="p-3 border-t border-[#2b2d31] flex items-center justify-between text-xs text-gray-400">
                <span className="truncate">GitHub połączony</span>
                <button
                  onClick={() => handleSaveToken("")}
                  className="text-red-400 hover:text-red-300 transition"
                >
                  Wyloguj token
                </button>
              </div>

            </div>

            {/* Main Content / Editor area */}
            <div className="flex-1 flex flex-col bg-[#141517]">
              {selectedRepo ? (
                activeFile ? (
                  <div className="flex-1 flex flex-col overflow-hidden">
                    {/* File Header */}
                    <div className="px-6 py-3 border-b border-[#2b2d31] bg-[#18191c] flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <FileCode className="w-4 h-4 text-purple-400" />
                        <span className="text-sm font-medium text-white">{activeFile.path}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <input
                          type="text"
                          placeholder="Komitet (Commit message)..."
                          value={commitMsg}
                          onChange={(e) => setCommitMsg(e.target.value)}
                          className="bg-[#141517] border border-[#2b2d31] rounded-lg px-3 py-1.5 text-xs text-white w-64 focus:outline-none focus:border-purple-500"
                        />
                        <button
                          onClick={handleSaveFile}
                          disabled={savingFile}
                          className="px-4 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-medium text-xs flex items-center gap-1.5 transition disabled:opacity-50"
                        >
                          {savingFile ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                          {saveSuccess ? "Zapisano!" : "Zapisz na GitHub"}
                        </button>
                        <a
                          href={`https://github.com/${selectedRepo.full_name}/blob/${selectedRepo.default_branch || "main"}/${activeFile.path}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-2 rounded-lg bg-[#2b2d31] hover:bg-[#35383f] text-gray-300 transition"
                          title="Otwórz na GitHub"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      </div>
                    </div>

                    {/* File Editor */}
                    <div className="flex-1 relative">
                      {loadingFile ? (
                        <div className="absolute inset-0 flex items-center justify-center bg-[#141517]/80">
                          <Loader2 className="w-8 h-8 animate-spin text-purple-500" />
                        </div>
                      ) : (
                        <textarea
                          value={fileContent}
                          onChange={(e) => setFileContent(e.target.value)}
                          className="w-full h-full bg-[#141517] text-gray-200 font-mono text-sm p-6 resize-none focus:outline-none leading-relaxed"
                          spellCheck={false}
                        />
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center text-gray-500 p-8 text-center">
                    <Folder className="w-12 h-12 mb-3 text-gray-600" />
                    <h3 className="text-base font-medium text-white mb-1">{selectedRepo.name}</h3>
                    <p className="text-xs max-w-sm text-gray-400 mb-4">{selectedRepo.description || "Wybierz plik z drzewa po lewej stronie, aby go przejrzeć lub edytować."}</p>
                    <a
                      href={selectedRepo.html_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-4 py-2 rounded-xl bg-[#2b2d31] hover:bg-[#35383f] text-white text-xs font-medium flex items-center gap-2 transition"
                    >
                      <ExternalLink className="w-4 h-4" /> Otwórz repozytorium w GitHub
                    </a>
                  </div>
                )
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-gray-500 p-8 text-center">
                  <Github className="w-16 h-16 mb-4 text-purple-500/40" />
                  <h3 className="text-lg font-semibold text-white mb-1">Wybierz repozytorium</h3>
                  <p className="text-xs max-w-sm text-gray-400">Wybierz repozytorium z listy po lewej stronie lub utworzyć nowe za pomocą przycisku <Plus className="w-3.5 h-3.5 inline mx-1" />.</p>
                </div>
              )}
            </div>

          </div>
        )}

      </div>

      {/* Create Repo Modal Dialog */}
      {showCreate && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-[#1e1f22] border border-[#2b2d31] rounded-2xl w-full max-w-md p-6 shadow-2xl">
            <h3 className="text-lg font-semibold text-white mb-4">Nowe Repozytorium GitHub</h3>
            <form onSubmit={handleCreateRepo} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-300 mb-1">Nazwa repozytorium</label>
                <input
                  type="text"
                  required
                  placeholder="np. moje-nowe-repo"
                  value={newRepoName}
                  onChange={(e) => setNewRepoName(e.target.value)}
                  className="w-full bg-[#141517] border border-[#2b2d31] rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-purple-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-300 mb-1">Opis (opcjonalnie)</label>
                <textarea
                  placeholder="Krótki opis projektu..."
                  value={newRepoDesc}
                  onChange={(e) => setNewRepoDesc(e.target.value)}
                  className="w-full bg-[#141517] border border-[#2b2d31] rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-purple-500 h-20 resize-none"
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="privateCheck"
                  checked={newRepoPrivate}
                  onChange={(e) => setNewRepoPrivate(e.target.checked)}
                  className="rounded bg-[#141517] border-[#2b2d31] text-purple-600 focus:ring-purple-500"
                />
                <label htmlFor="privateCheck" className="text-xs text-gray-300 cursor-pointer">
                  Repozytorium prywatne
                </label>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 rounded-xl bg-[#2b2d31] hover:bg-[#35383f] text-gray-300 text-xs font-medium transition"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-medium transition flex items-center gap-2 disabled:opacity-50"
                >
                  {creating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Utwórz repozytorium
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
