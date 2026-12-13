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
  Key,
  Github,
  FileText,
  FileJson,
  Code2,
  Info,
  Check,
  Sparkles,
} from "lucide-react";
import {
  fetchRepositories,
  createRepository,
  fetchRepoContents,
  getFileContent,
  updateFileContent,
  getStoredGitHubToken,
  setStoredGitHubToken,
  type GitHubRepo,
  type GitHubContentItem,
} from "../services/githubService";
import { signInWithGithubPopup, formatFirebaseAuthError, GithubAuthProvider } from "../firebase";

interface GitHubManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeRepo?: string;
  onSelectActiveRepo?: (repoFullName: string) => void;
  onSendFileToChat?: (repoFullName: string, filePath: string, fileContent: string) => void;
}

export function GitHubManagerModal({
  isOpen,
  onClose,
  activeRepo,
  onSelectActiveRepo,
  onSendFileToChat,
}: GitHubManagerModalProps) {
  const [token, setToken] = useState<string>(() => getStoredGitHubToken());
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
    setStoredGitHubToken(clean);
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
    setCommitMsg(`Aktualizacja ${item.name} przez Kaskada AI`);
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

  const getFileIcon = (name: string, type: "file" | "dir") => {
    if (type === "dir") return <Folder className="w-4 h-4 text-amber-400 shrink-0" />;
    const ext = name.split(".").pop()?.toLowerCase();
    if (ext === "json") return <FileJson className="w-4 h-4 text-emerald-400 shrink-0" />;
    if (ext === "md") return <FileText className="w-4 h-4 text-sky-400 shrink-0" />;
    if (["ts", "tsx", "js", "jsx", "py", "rs", "go", "java"].includes(ext || "")) {
      return <Code2 className="w-4 h-4 text-gray-300 shrink-0" />;
    }
    return <FileCode className="w-4 h-4 text-gray-400 shrink-0" />;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4 animate-fadeIn">
      <div className="bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-2xl w-full max-w-6xl h-[88vh] flex flex-col shadow-2xl overflow-hidden text-[var(--text)] font-sans">
        
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--border)] bg-[var(--bg-sidebar)]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-white/5 text-[var(--text)] flex items-center justify-center border border-[var(--border)]">
              <Github className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-[var(--text)] tracking-wide">Repozytoria GitHub</h2>
                <span className="px-2 py-0.5 rounded bg-white/5 text-[var(--text-muted)] border border-[var(--border)] text-[10px] font-mono">
                  Sync
                </span>
              </div>
              <p className="text-xs text-[var(--text-muted)]">Przeglądaj, twórz repozytoria oraz edytuj pliki z commitami</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-white/5 transition"
            aria-label="Zamknij"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Token Setup Bar if no token */}
        {!token ? (
          <div className="p-10 flex flex-col items-center justify-center flex-1 gap-6 text-center bg-[var(--bg)] overflow-y-auto">
            <div className="w-16 h-16 rounded-2xl bg-white/5 text-[var(--text)] flex items-center justify-center border border-[var(--border)] shadow-md mb-2">
              <Github className="w-8 h-8" />
            </div>
            <div className="max-w-md w-full">
              <h3 className="text-xl font-bold text-[var(--text)] mb-2">Połącz konto GitHub</h3>
              <p className="text-sm text-[var(--text-muted)] mb-6 leading-relaxed">
                Zarządzaj swoimi projektami i repozytoriami bezpośrednio z Kaskada AI.
              </p>
              
              <div className="mb-5 text-left bg-[var(--bg-elevated)] border border-[var(--border)] p-4 rounded-xl shadow-inner space-y-3">
                <div className="flex items-start gap-2.5 text-xs text-[var(--text-muted)]">
                  <Info className="w-4 h-4 text-[var(--text)] shrink-0 mt-0.5" />
                  <p className="leading-relaxed">
                    <strong>Zakres uprawnień:</strong> Standardowe logowanie GitHub OAuth udostępnia repozytoria zgodnie z uprawnieniami konta. Aby ograniczyć dostęp wyłącznie do wybranych repozytoriów, wklej poniżej Personal Access Token (PAT) wygenerowany dla konkretnych projektów.
                  </p>
                </div>
              </div>

              <button
                onClick={handleGithubOAuthLogin}
                className="w-full mb-4 py-3 px-5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white font-medium flex items-center justify-center gap-2.5 transition text-sm shadow-sm"
              >
                <Github className="w-4 h-4" />
                Połącz z GitHub przez OAuth
              </button>

              <div className="flex items-center gap-4 my-5">
                <div className="flex-1 h-px bg-[var(--border)]" />
                <span className="text-xs text-[var(--text-muted)] uppercase tracking-wider font-mono">lub wklej token osobisty (PAT)</span>
                <div className="flex-1 h-px bg-[var(--border)]" />
              </div>

              <div className="flex gap-2.5">
                <input
                  type="password"
                  placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                  value={inputToken}
                  onChange={(e) => setInputToken(e.target.value)}
                  className="flex-1 bg-[var(--bg-input)] border border-[var(--border)] rounded-xl px-4 py-2.5 text-sm text-[var(--text)] focus:outline-none focus:border-[var(--accent)] font-mono"
                />
                <button
                  onClick={() => handleSaveToken(inputToken)}
                  className="px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-[var(--text)] font-medium text-sm transition border border-[var(--border)]"
                >
                  Zapisz token
                </button>
              </div>
            </div>
            {error && <p className="text-xs text-red-400 mt-2 bg-red-950/40 px-4 py-2 rounded-lg border border-red-800/40">{error}</p>}
          </div>
        ) : (
          <div className="flex-1 flex overflow-hidden bg-[var(--bg)]">
            
            {/* Sidebar / Repo List or File Tree */}
            <div className="w-80 border-r border-[var(--border)] flex flex-col bg-[var(--bg-sidebar)]">
              
              {/* Top controls in sidebar */}
              <div className="p-3 border-b border-[var(--border)] flex items-center gap-2 bg-[var(--bg-sidebar)]">
                {selectedRepo ? (
                  <button
                    onClick={() => {
                      setSelectedRepo(null);
                      setActiveFile(null);
                    }}
                    className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-[var(--text)] transition border border-[var(--border)]"
                    title="Powrót do listy repozytoriów"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                ) : null}
                <div className="relative flex-1">
                  <Search className="w-4 h-4 absolute left-3 top-2.5 text-[var(--text-muted)]" />
                  <input
                    type="text"
                    placeholder={selectedRepo ? "Szukaj plików w repo..." : "Szukaj repozytoriów..."}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded-xl pl-9 pr-3 py-2 text-xs text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
                {!selectedRepo && (
                  <button
                    onClick={() => setShowCreate(true)}
                    className="p-2 rounded-xl bg-white/10 hover:bg-white/15 text-[var(--text)] transition border border-[var(--border)]"
                    title="Utwórz nowe repozytorium"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* List Area */}
              <div className="flex-1 overflow-y-auto p-3 space-y-1.5 custom-scrollbar">
                {error && (
                  <div className="p-3 mb-2 rounded-xl bg-red-950/40 border border-red-800/40 text-xs text-red-300">
                    {error}
                  </div>
                )}

                {!selectedRepo ? (
                  // Repo List
                  loadingRepos ? (
                    <div className="flex flex-col items-center justify-center py-20 text-[var(--text-muted)] gap-3">
                      <Loader2 className="w-5 h-5 animate-spin text-[var(--text-muted)]" />
                      <span className="text-xs">Ładowanie repozytoriów...</span>
                    </div>
                  ) : filteredRepos.length === 0 ? (
                    <div className="text-center py-16 text-[var(--text-muted)] text-xs flex flex-col items-center gap-2">
                      <Github className="w-8 h-8 opacity-30" />
                      <span>Brak repozytoriów</span>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {filteredRepos.map((repo) => (
                        <button
                          key={repo.id}
                          onClick={() => openRepo(repo)}
                          className="w-full text-left p-3 rounded-xl bg-white/5 hover:bg-white/10 transition flex items-start gap-3 group border border-[var(--border)] hover:border-[var(--border-strong)]"
                        >
                          <div className="w-8 h-8 rounded-lg bg-white/5 group-hover:bg-white/10 flex items-center justify-center text-[var(--text-muted)] group-hover:text-[var(--text)] shrink-0 transition">
                            {repo.private ? <Lock className="w-4 h-4" /> : <Globe className="w-4 h-4" />}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between">
                              <span className="text-sm font-medium text-[var(--text)] truncate">{repo.name}</span>
                            </div>
                            <p className="text-xs text-[var(--text-muted)] truncate mt-0.5">{repo.description || "Brak opisu"}</p>
                            <div className="flex items-center gap-2 mt-1.5 text-[11px] text-[var(--text-muted)] font-mono">
                              <span className="flex items-center gap-1">
                                <GitBranch className="w-3 h-3" /> {repo.default_branch || "main"}
                              </span>
                              <span>·</span>
                              <span>{new Date(repo.updated_at).toLocaleDateString()}</span>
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
                    <div className="px-2 py-1.5 text-xs text-[var(--text-muted)] flex items-center gap-1.5 flex-wrap border-b border-[var(--border)] mb-2 pb-2 font-mono">
                      <button
                        onClick={() => handleBreadcrumbClick(-1)}
                        className="hover:text-[var(--text)] font-semibold underline"
                      >
                        {selectedRepo.name}
                      </button>
                      {pathStack.map((p, idx) => (
                        <span key={p.path} className="flex items-center gap-1">
                          <span className="opacity-50">/</span>
                          <button
                            onClick={() => handleBreadcrumbClick(idx)}
                            className="hover:text-[var(--text)] underline"
                          >
                            {p.name}
                          </button>
                        </span>
                      ))}
                    </div>

                    {loadingContents ? (
                      <div className="flex items-center justify-center py-16 text-[var(--text-muted)] gap-2">
                        <Loader2 className="w-5 h-5 animate-spin text-[var(--text-muted)]" />
                        <span className="text-xs">Pobieranie plików...</span>
                      </div>
                    ) : contents.length === 0 ? (
                      <div className="text-center py-12 text-[var(--text-muted)] text-xs">Pusty katalog</div>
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
                              className={`w-full text-left px-3 py-2 rounded-lg transition flex items-center gap-2 text-xs font-medium ${
                                activeFile?.sha === item.sha
                                  ? "bg-white/10 text-[var(--text)] border border-[var(--border-strong)]"
                                  : "hover:bg-white/5 text-[var(--text-muted)] hover:text-[var(--text)] border border-transparent"
                              }`}
                            >
                              {getFileIcon(item.name, item.type)}
                              <span className="truncate flex-1">{item.name}</span>
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Logout Token Footer */}
              <div className="p-3 border-t border-[var(--border)] flex items-center justify-between text-xs bg-[var(--bg-sidebar)]">
                <span className="text-[var(--text-muted)] truncate flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" /> Połączono
                </span>
                <button
                  onClick={() => handleSaveToken("")}
                  className="text-red-400 hover:text-red-300 transition font-medium"
                >
                  Wyloguj token
                </button>
              </div>

            </div>

            {/* Main Content / Editor area */}
            <div className="flex-1 flex flex-col bg-[var(--bg)]">
              {selectedRepo ? (
                activeFile ? (
                  <div className="flex-1 flex flex-col overflow-hidden">
                    {/* File Header */}
                    <div className="px-6 py-3 border-b border-[var(--border)] bg-[var(--bg-sidebar)] flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        {getFileIcon(activeFile.name, activeFile.type)}
                        <div>
                          <span className="text-xs font-mono font-medium text-[var(--text)]">{activeFile.path}</span>
                          <span className="text-[10px] text-[var(--text-muted)] ml-2 font-mono">({activeFile.size} B)</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <input
                          type="text"
                          placeholder="Opis commitu..."
                          value={commitMsg}
                          onChange={(e) => setCommitMsg(e.target.value)}
                          className="bg-[var(--bg-input)] border border-[var(--border)] rounded-lg px-3 py-1.5 text-xs text-[var(--text)] w-64 focus:outline-none focus:border-[var(--accent)] font-mono"
                        />
                        {onSendFileToChat && (
                          <button
                            type="button"
                            onClick={() => {
                              onSendFileToChat(selectedRepo.full_name, activeFile.path, fileContent);
                              onClose();
                            }}
                            className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-[var(--text)] text-xs font-medium flex items-center gap-1.5 transition border border-[var(--border)]"
                            title="Prześlij ten plik do czatu do edycji przez AI"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>Edytuj w AI</span>
                          </button>
                        )}
                        <button
                          onClick={handleSaveFile}
                          disabled={savingFile}
                          className="px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white font-medium text-xs flex items-center gap-1.5 transition disabled:opacity-50"
                        >
                          {savingFile ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                          {saveSuccess ? "Zapisano!" : "Commit & Push"}
                        </button>
                        <a
                          href={`https://github.com/${selectedRepo.full_name}/blob/${selectedRepo.default_branch || "main"}/${activeFile.path}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-[var(--text-muted)] hover:text-[var(--text)] transition border border-[var(--border)]"
                          title="Otwórz na GitHub"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      </div>
                    </div>

                    {/* File Editor */}
                    <div className="flex-1 relative bg-[var(--bg)]">
                      {loadingFile ? (
                        <div className="absolute inset-0 flex items-center justify-center bg-[var(--bg)]/80 backdrop-blur-sm gap-2">
                          <Loader2 className="w-5 h-5 animate-spin text-[var(--text-muted)]" />
                          <span className="text-xs text-[var(--text-muted)]">Wczytywanie...</span>
                        </div>
                      ) : (
                        <textarea
                          value={fileContent}
                          onChange={(e) => setFileContent(e.target.value)}
                          className="w-full h-full bg-[var(--bg)] text-[var(--text)] font-mono text-xs p-6 resize-none focus:outline-none leading-relaxed"
                          spellCheck={false}
                        />
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center text-[var(--text-muted)] p-8 text-center bg-[var(--bg)]">
                    <div className="w-12 h-12 rounded-2xl bg-white/5 text-[var(--text)] flex items-center justify-center border border-[var(--border)] mb-3">
                      <Code2 className="w-6 h-6" />
                    </div>
                    <h3 className="text-base font-semibold text-[var(--text)] mb-1">{selectedRepo.name}</h3>
                    <p className="text-xs max-w-md text-[var(--text-muted)] mb-5 leading-relaxed">{selectedRepo.description || "Wybierz plik z drzewa po lewej stronie, aby rozpocząć edycję kodu."}</p>
                    <div className="flex items-center gap-2.5 flex-wrap justify-center">
                      {onSelectActiveRepo && (
                        <button
                          type="button"
                          onClick={() => {
                            onSelectActiveRepo(selectedRepo.full_name);
                            onClose();
                          }}
                          className={`px-4 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 transition ${
                            activeRepo === selectedRepo.full_name
                              ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                              : "bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white"
                          }`}
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>
                            {activeRepo === selectedRepo.full_name
                              ? "Aktywne repozytorium w czacie"
                              : "Ustaw jako aktywne repo w czacie AI"}
                          </span>
                        </button>
                      )}
                      <a
                        href={selectedRepo.html_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-[var(--text)] text-xs font-medium flex items-center gap-2 transition border border-[var(--border)]"
                      >
                        <ExternalLink className="w-4 h-4" /> Otwórz w GitHub
                      </a>
                    </div>
                  </div>
                )
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-[var(--text-muted)] p-8 text-center bg-[var(--bg)]">
                  <div className="w-16 h-16 rounded-2xl bg-white/5 text-[var(--text)] flex items-center justify-center border border-[var(--border)] mb-3">
                    <Github className="w-8 h-8" />
                  </div>
                  <h3 className="text-lg font-semibold text-[var(--text)] mb-1">Wybierz repozytorium</h3>
                  <p className="text-xs max-w-sm text-[var(--text-muted)] leading-relaxed">Wybierz projekt z listy po lewej stronie lub utwórz nowy.</p>
                </div>
              )}
            </div>

          </div>
        )}

      </div>

      {/* Create Repo Modal Dialog */}
      {showCreate && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-fadeIn">
          <div className="bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-2xl w-full max-w-md p-6 shadow-2xl text-[var(--text)]">
            <h3 className="text-base font-bold text-[var(--text)] mb-1">Nowe Repozytorium GitHub</h3>
            <p className="text-xs text-[var(--text-muted)] mb-5">Utwórz repozytorium z automatycznym plikiem README.md</p>
            <form onSubmit={handleCreateRepo} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">Nazwa repozytorium</label>
                <input
                  type="text"
                  required
                  placeholder="np. moj-projekt"
                  value={newRepoName}
                  onChange={(e) => setNewRepoName(e.target.value)}
                  className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded-xl px-3.5 py-2 text-sm text-[var(--text)] focus:outline-none focus:border-[var(--accent)] font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">Opis (opcjonalnie)</label>
                <textarea
                  placeholder="Krótki opis projektu..."
                  value={newRepoDesc}
                  onChange={(e) => setNewRepoDesc(e.target.value)}
                  className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded-xl px-3.5 py-2 text-sm text-[var(--text)] focus:outline-none focus:border-[var(--accent)] h-20 resize-none"
                />
              </div>
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="privateCheck"
                  checked={newRepoPrivate}
                  onChange={(e) => setNewRepoPrivate(e.target.checked)}
                  className="rounded bg-[var(--bg-input)] border-[var(--border)] text-[var(--accent)] focus:ring-[var(--accent)] w-4 h-4"
                />
                <label htmlFor="privateCheck" className="text-xs text-[var(--text-muted)] cursor-pointer select-none">
                  Repozytorium prywatne
                </label>
              </div>
              <div className="flex justify-end gap-2.5 pt-3">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-[var(--text-muted)] hover:text-[var(--text)] text-xs font-medium transition border border-[var(--border)]"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-5 py-2 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium transition flex items-center gap-2 disabled:opacity-50"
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
