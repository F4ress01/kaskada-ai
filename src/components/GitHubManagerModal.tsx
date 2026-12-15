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
  Github,
  FileText,
  FileJson,
  Code2,
  Info,
  Check,
  Sparkles,
  ShieldCheck,
  RefreshCw,
  Trash2,
  Play,
  FlaskConical,
  Zap,
} from "lucide-react";
import {
  fetchRepositories,
  createRepository,
  fetchRepoContents,
  getFileContent,
  updateFileContent,
  getStoredGitHubToken,
  setStoredGitHubToken,
  verifyGitHubToken,
  getSavedGitHubAccounts,
  saveGitHubAccount,
  removeSavedGitHubAccount,
  switchStoredGitHubAccount,
  subscribeGitHubTokenChange,
  type GitHubRepo,
  type GitHubContentItem,
  type SavedGitHubAccount,
} from "../services/githubService";
import { getGithubRepoToken, formatFirebaseAuthError } from "../firebase";
import type { ArtifactItem } from "../types";
import { isPreviewableLang } from "./MarkdownContent";
import { isTestCode } from "../services/testRunner";
import { saveActiveGithubRepo } from "../utils/storage";

interface GitHubManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeRepo?: string;
  onSelectActiveRepo?: (repoFullName: string) => void;
  onSendFileToChat?: (repoFullName: string, filePath: string, fileContent: string) => void;
  onOpenArtifact?: (artifact: ArtifactItem) => void;
  onRefreshRepoTree?: () => void;
  githubAutoApprove?: boolean;
  onToggleGithubAutoApprove?: (enabled: boolean) => void;
}

export function GitHubManagerModal({
  isOpen,
  onClose,
  activeRepo,
  onSelectActiveRepo,
  onSendFileToChat,
  onOpenArtifact,
  onRefreshRepoTree,
  githubAutoApprove = false,
  onToggleGithubAutoApprove,
}: GitHubManagerModalProps) {
  const [token, setToken] = useState<string>(() => getStoredGitHubToken());
  const [savedAccounts, setSavedAccounts] = useState<SavedGitHubAccount[]>(() =>
    getSavedGitHubAccounts()
  );
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [accessScope, setAccessScope] = useState<"all" | "selected">("all");
  const [inputToken, setInputToken] = useState("");
  const [verifyingToken, setVerifyingToken] = useState(false);
  const [oauthLoading, setOauthLoading] = useState(false);
  const [connectedLogin, setConnectedLogin] = useState<string>("");
  const [scopeWarning, setScopeWarning] = useState<string | null>(null);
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
  const [, setCurrentPath] = useState<string>("");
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
    return subscribeGitHubTokenChange(() => {
      setToken(getStoredGitHubToken());
      setSavedAccounts(getSavedGitHubAccounts());
    });
  }, []);

  useEffect(() => {
    if (isOpen) {
      setSavedAccounts(getSavedGitHubAccounts());
      setToken(getStoredGitHubToken());
      setSwitchingAccount(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && token) {
      loadRepos(token);
      verifyGitHubToken(token)
        .then((info) => {
          setConnectedLogin(info.login);
          const next = saveGitHubAccount({
            login: info.login,
            name: info.name,
            token,
            accessType: info.isFineGrained ? "pat" : "oauth",
            updatedAt: Date.now(),
          });
          setSavedAccounts(next);
          if (!info.hasRepoScope) {
            setScopeWarning(
              "Zapisany token nie ma zakresu \"repo\" — odczyt publicznych repozytoriów działa, ale commity i PR-y wymagają tokena z uprawnieniem zapisu."
            );
          } else {
            setScopeWarning(null);
          }
        })
        .catch(() => {
          // Błąd repozytoriów obsłużony w loadRepos
        });
    }
  }, [isOpen, token]);

  const resetBrowserState = () => {
    setSelectedRepo(null);
    setActiveFile(null);
    setPathStack([]);
    setCurrentPath("");
    setContents([]);
    setSearchQuery("");
    setSaveSuccess(false);
  };

  const clearActiveRepoIfNeeded = (nextLogin?: string) => {
    if (!activeRepo) return;
    if (!nextLogin || (connectedLogin && connectedLogin.toLowerCase() !== nextLogin.toLowerCase())) {
      onSelectActiveRepo?.("");
      saveActiveGithubRepo("");
    }
  };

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

  const handleSaveToken = async (t: string) => {
    const clean = t.trim();
    if (!clean) {
      setToken("");
      setStoredGitHubToken("");
      setConnectedLogin("");
      setScopeWarning(null);
      setError(null);
      setRepos([]);
      resetBrowserState();
      clearActiveRepoIfNeeded();
      return;
    }

    setVerifyingToken(true);
    setError(null);
    setScopeWarning(null);
    try {
      const info = await verifyGitHubToken(clean);
      clearActiveRepoIfNeeded(info.login);
      resetBrowserState();
      setConnectedLogin(info.login);
      const nextAccounts = saveGitHubAccount({
        login: info.login,
        name: info.name,
        token: clean,
        accessType: info.isFineGrained ? "pat" : "oauth",
        updatedAt: Date.now(),
      });
      setSavedAccounts(nextAccounts);
      if (!info.hasRepoScope) {
        setScopeWarning(
          "Token nie ma zakresu \"repo\" — przeglądanie zadziała, ale zapisy i Pull Requesty mogą zostać odrzucone."
        );
      }
      setToken(clean);
      setStoredGitHubToken(clean);
      setInputToken("");
      setSwitchingAccount(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Nie udało się zweryfikować tokena GitHub.");
    } finally {
      setVerifyingToken(false);
    }
  };

  const handleSwitchSavedAccount = (account: SavedGitHubAccount) => {
    clearActiveRepoIfNeeded(account.login);
    resetBrowserState();
    setError(null);
    setScopeWarning(null);
    const switched = switchStoredGitHubAccount(account.login);
    if (switched) {
      setConnectedLogin(switched.login);
      setToken(switched.token);
      setSavedAccounts(getSavedGitHubAccounts());
      setSwitchingAccount(false);
    }
  };

  const handleRemoveSavedAccount = (login: string) => {
    const wasActive = connectedLogin.toLowerCase() === login.toLowerCase();
    const next = removeSavedGitHubAccount(login);
    setSavedAccounts(next);
    const nextToken = getStoredGitHubToken();
    setToken(nextToken);
    if (wasActive || !nextToken) {
      resetBrowserState();
      clearActiveRepoIfNeeded(next[0]?.login);
      if (!nextToken) {
        setConnectedLogin("");
        setRepos([]);
      }
    }
  };

  const handleGithubOAuthLogin = async () => {
    setError(null);
    setScopeWarning(null);
    setOauthLoading(true);
    try {
      const accessToken = await getGithubRepoToken({
        switchAccount: switchingAccount || savedAccounts.length > 0,
      });
      if (accessToken) {
        await handleSaveToken(accessToken);
      } else {
        setError(
          "Zalogowano przez GitHub, ale Firebase nie zwrócił tokena OAuth. Przełącz powyżej na token osobisty (PAT) i wklej go ręcznie."
        );
      }
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setOauthLoading(false);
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
      onRefreshRepoTree?.();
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
    if (type === "dir") return <Folder className="w-4 h-4 gh-text-warn shrink-0" />;
    const ext = name.split(".").pop()?.toLowerCase();
    if (ext === "json") return <FileJson className="w-4 h-4 gh-text-success shrink-0" />;
    if (ext === "md") return <FileText className="w-4 h-4 gh-text-info shrink-0" />;
    if (["ts", "tsx", "js", "jsx", "py", "rs", "go", "java"].includes(ext || "")) {
      return <Code2 className="w-4 h-4 text-[var(--text)] shrink-0" />;
    }
    return <FileCode className="w-4 h-4 text-[var(--text-muted)] shrink-0" />;
  };

  const activeFileExt = activeFile?.name.split(".").pop()?.toLowerCase() || "";
  const activeFilePreviewable = Boolean(activeFile && isPreviewableLang(activeFileExt));
  const activeFileIsTest = Boolean(
    activeFile && !activeFilePreviewable && isTestCode(activeFileExt, fileContent)
  );
  const showConnectView = !token || switchingAccount;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-2 sm:p-4 animate-fadeIn">
      <div className="bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-xl sm:rounded-2xl w-full max-w-6xl h-[94dvh] sm:h-[88vh] flex flex-col shadow-2xl overflow-hidden text-[var(--text)] font-sans">
        
        {/* Header */}
        <div className="flex items-center justify-between px-3 sm:px-6 py-3 sm:py-4 border-b border-[var(--border)] bg-[var(--bg-sidebar)] gap-2">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl gh-surface text-[var(--text)] flex items-center justify-center border border-[var(--border)] shrink-0">
              <Github className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-[var(--text)] tracking-wide truncate">
                {switchingAccount ? "Zmień konto GitHub" : "Repozytoria GitHub"}
              </h2>
              <p className="hidden sm:block text-xs text-[var(--text-muted)] truncate">
                Przeglądaj, twórz repozytoria oraz edytuj pliki z commitami
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {token && !switchingAccount && onToggleGithubAutoApprove && (
              <button
                type="button"
                onClick={() => onToggleGithubAutoApprove(!githubAutoApprove)}
                title="Gdy włączone, AI od razu odczytuje, tworzy i zapisuje pliki na GitHubie bez pytania o zgodę za każdym razem"
                className={`px-3 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition ${
                  githubAutoApprove
                    ? "gh-badge-commit border-transparent"
                    : "gh-surface gh-surface-hover border-[var(--border)] text-[var(--text)]"
                }`}
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{githubAutoApprove ? "Auto-GitHub: Wł." : "Auto-GitHub: Wył."}</span>
              </button>
            )}
            {switchingAccount && token && (
              <button
                type="button"
                onClick={() => {
                  setSwitchingAccount(false);
                  setError(null);
                }}
                className="px-3 py-1.5 rounded-xl gh-surface gh-surface-hover text-xs font-medium text-[var(--text)] border border-[var(--border)] transition"
              >
                Anuluj
              </button>
            )}
            <button
              onClick={onClose}
              className="p-2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-[var(--text)] gh-surface-hover transition"
              aria-label="Zamknij"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Connect or Switch Account Screen */}
        {showConnectView ? (
          <div className="p-4 sm:p-8 md:p-10 flex flex-col items-center justify-start sm:justify-center flex-1 gap-5 text-center bg-[var(--bg)] overflow-y-auto">
            <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl gh-surface text-[var(--text)] flex items-center justify-center border border-[var(--border)] shrink-0">
              <Github className="w-6 h-6 sm:w-7 sm:h-7" />
            </div>
            <div className="max-w-lg w-full">
              <h3 className="text-lg sm:text-xl font-bold text-[var(--text)] mb-1.5">
                {switchingAccount ? "Przełącz lub połącz konto GitHub" : "Połącz konto GitHub"}
              </h3>
              <p className="text-xs sm:text-sm text-[var(--text-muted)] mb-5 leading-relaxed">
                Wybierz zapisane konto albo zaloguj się na inne konto (OAuth lub token PAT).
              </p>

              {/* Saved Accounts List */}
              {savedAccounts.length > 0 && (
                <div className="mb-5 text-left space-y-2">
                  <div className="text-xs font-semibold text-[var(--text-muted)] px-1">
                    Zapisane konta GitHub ({savedAccounts.length})
                  </div>
                  <div className="space-y-1.5">
                    {savedAccounts.map((acc) => {
                      const isCurrent = acc.token === token;
                      return (
                        <div
                          key={acc.login}
                          className={`flex items-center justify-between gap-2 p-2.5 sm:p-3 rounded-xl border transition ${
                            isCurrent
                              ? "gh-surface-active"
                              : "bg-[var(--bg-elevated)] border-[var(--border)]"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleSwitchSavedAccount(acc)}
                            className="flex-1 min-w-0 flex items-center gap-2.5 text-left"
                          >
                            <div className="w-8 h-8 rounded-lg gh-surface border border-[var(--border)] flex items-center justify-center shrink-0">
                              <Github className="w-4 h-4 text-[var(--text)]" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs sm:text-sm font-semibold text-[var(--text)] truncate">
                                @{acc.login}
                                {acc.name ? ` · ${acc.name}` : ""}
                              </div>
                              <div className="text-[11px] text-[var(--text-muted)] font-mono">
                                {acc.accessType === "pat"
                                  ? "Wybrane repozytoria (PAT)"
                                  : "Wszystkie repozytoria (OAuth)"}
                                {isCurrent ? " · Aktywne" : ""}
                              </div>
                            </div>
                          </button>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {!isCurrent && (
                              <button
                                type="button"
                                onClick={() => handleSwitchSavedAccount(acc)}
                                className="px-2.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium transition"
                              >
                                Przełącz
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleRemoveSavedAccount(acc.login)}
                              className="p-2 rounded-lg text-[var(--text-muted)] hover:text-[var(--danger)] gh-surface-hover transition"
                              title={`Usuń zapisane konto @${acc.login}`}
                              aria-label={`Usuń konto ${acc.login}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Wybór zakresu dostępu: wszystkie vs wybrane */}
              <div
                className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-4 text-left"
                role="radiogroup"
                aria-label="Zakres dostępu do repozytoriów GitHub"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={accessScope === "all"}
                  onClick={() => {
                    setAccessScope("all");
                    setError(null);
                  }}
                  className={`p-3.5 rounded-xl border transition text-left ${
                    accessScope === "all"
                      ? "gh-surface-active text-[var(--text)]"
                      : "bg-[var(--bg-elevated)] border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
                  }`}
                >
                  <div className="flex items-center gap-2 font-semibold text-xs mb-1 text-[var(--text)]">
                    <Globe className="w-4 h-4 shrink-0" />
                    <span>Wszystkie repozytoria</span>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] leading-snug">
                    Logowanie przez GitHub OAuth (zakres <code className="font-mono">repo</code>).
                  </p>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={accessScope === "selected"}
                  onClick={() => {
                    setAccessScope("selected");
                    setError(null);
                  }}
                  className={`p-3.5 rounded-xl border transition text-left ${
                    accessScope === "selected"
                      ? "gh-surface-active text-[var(--text)]"
                      : "bg-[var(--bg-elevated)] border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
                  }`}
                >
                  <div className="flex items-center gap-2 font-semibold text-xs mb-1 text-[var(--text)]">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>Wybrane repozytoria</span>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] leading-snug">
                    Fine-grained PAT ograniczony wyłącznie do wskazanych repo.
                  </p>
                </button>
              </div>

              {accessScope === "all" ? (
                <div className="bg-[var(--bg-elevated)] border border-[var(--border)] p-4 sm:p-5 rounded-xl text-left space-y-3.5">
                  <div className="flex items-start gap-2.5 text-xs text-[var(--text-muted)]">
                    <Info className="w-4 h-4 text-[var(--text)] shrink-0 mt-0.5" />
                    <p className="leading-relaxed">
                      Otworzy się okno autoryzacji GitHub. Przełączenie konta OAuth dla repozytoriów nie wyloguje Cię z bieżącej sesji Kaskada AI.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleGithubOAuthLogin()}
                    disabled={oauthLoading || verifyingToken}
                    className="w-full py-2.5 px-4 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white font-medium flex items-center justify-center gap-2.5 transition text-sm disabled:opacity-50"
                  >
                    {oauthLoading || verifyingToken ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Github className="w-4 h-4" />
                    )}
                    <span>
                      {oauthLoading
                        ? "Logowanie przez GitHub..."
                        : switchingAccount
                          ? "Zaloguj na inne konto (OAuth)"
                          : "Połącz wszystkie repozytoria (OAuth)"}
                    </span>
                  </button>
                  <div className="text-[11px] text-[var(--text-muted)] flex items-center justify-between gap-2 flex-wrap">
                    <span>GitHub automatycznie używa sesji z przeglądarki.</span>
                    <a
                      href="https://github.com/logout"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline text-[var(--text)] hover:text-[var(--accent)]"
                    >
                      Wyloguj sesję na github.com ↗
                    </a>
                  </div>
                </div>
              ) : (
                <div className="bg-[var(--bg-elevated)] border border-[var(--border)] p-4 sm:p-5 rounded-xl text-left space-y-4">
                  <div className="text-xs text-[var(--text-muted)] space-y-2 leading-relaxed">
                    <p>
                      <strong className="text-[var(--text)]">1.</strong>{" "}
                      <a
                        href="https://github.com/settings/personal-access-tokens/new"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline text-[var(--text)] hover:text-[var(--accent)]"
                      >
                        Utwórz Fine-grained Personal Access Token na GitHub
                      </a>
                      , w sekcji <em>Repository access</em> wybierz <strong>Only select repositories</strong> oraz nadaj uprawnienia{" "}
                      <code className="font-mono">Contents</code> i <code className="font-mono">Pull requests</code> (Read and write).
                    </p>
                    <p>
                      <strong className="text-[var(--text)]">2.</strong> Wklej token innego lub wybranego konta poniżej:
                    </p>
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSaveToken(inputToken);
                    }}
                    className="flex flex-col sm:flex-row gap-2.5"
                  >
                    <input
                      type="password"
                      placeholder="github_pat_... lub ghp_..."
                      value={inputToken}
                      onChange={(e) => setInputToken(e.target.value)}
                      className="flex-1 bg-[var(--bg-input)] border border-[var(--border)] rounded-xl px-4 py-2.5 text-sm text-[var(--text)] focus:outline-none focus:border-[var(--accent)] font-mono"
                    />
                    <button
                      type="submit"
                      disabled={verifyingToken || !inputToken.trim()}
                      className="px-5 py-2.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white font-medium text-sm transition flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      {verifyingToken && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Połącz wybrane</span>
                    </button>
                  </form>
                </div>
              )}
            </div>
            {error && <p className="text-xs gh-alert-danger mt-1 px-4 py-2 rounded-lg max-w-lg">{error}</p>}
          </div>
        ) : (
          <div className="flex-1 flex overflow-hidden bg-[var(--bg)] min-w-0">
            
            {/* Sidebar / Repo List or File Tree (Full-width master view on mobile when no file open) */}
            <div
              className={`w-full md:w-80 shrink-0 border-r border-[var(--border)] flex-col bg-[var(--bg-sidebar)] min-w-0 ${
                activeFile ? "hidden md:flex" : "flex"
              }`}
            >
              
              {/* Top controls in sidebar */}
              <div className="p-3 border-b border-[var(--border)] flex items-center gap-2 bg-[var(--bg-sidebar)]">
                {selectedRepo ? (
                  <button
                    onClick={() => {
                      setSelectedRepo(null);
                      setActiveFile(null);
                    }}
                    className="p-2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl gh-surface gh-surface-hover text-[var(--text)] transition border border-[var(--border)] shrink-0"
                    title="Powrót do listy repozytoriów"
                    aria-label="Powrót do listy repozytoriów"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                ) : null}
                <div className="relative flex-1 min-w-0">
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
                    className="p-2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl gh-surface gh-surface-hover text-[var(--text)] transition border border-[var(--border)] shrink-0"
                    title="Utwórz nowe repozytorium"
                    aria-label="Utwórz nowe repozytorium"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Mobile-only active repo action strip when browsing files */}
              {selectedRepo && !activeFile && (
                <div className="md:hidden px-3 py-2.5 border-b border-[var(--border)] bg-[var(--bg-elevated)] flex items-center justify-between gap-2">
                  {onSelectActiveRepo && (
                    <button
                      type="button"
                      onClick={() => {
                        onSelectActiveRepo(selectedRepo.full_name);
                        onClose();
                      }}
                      className={`flex-1 px-3 py-2 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 transition ${
                        activeRepo === selectedRepo.full_name
                          ? "gh-alert-success"
                          : "bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white"
                      }`}
                    >
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        {activeRepo === selectedRepo.full_name ? "Aktywne w czacie" : "Ustaw jako aktywne repo"}
                      </span>
                    </button>
                  )}
                  <a
                    href={selectedRepo.html_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2 rounded-xl gh-surface gh-surface-hover text-[var(--text)] border border-[var(--border)] shrink-0"
                    title="Otwórz w GitHub"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                </div>
              )}

              {/* List Area */}
              <div className="flex-1 overflow-y-auto p-3 space-y-1.5 custom-scrollbar">
                {scopeWarning && (
                  <div className="p-3 mb-2 rounded-xl gh-alert-warn text-xs">
                    {scopeWarning}
                  </div>
                )}

                {error && (
                  <div className="p-3 mb-2 rounded-xl gh-alert-danger text-xs">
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
                          className="w-full text-left p-3 rounded-xl gh-surface gh-surface-hover transition flex items-start gap-3 group border border-[var(--border)] hover:border-[var(--border-strong)]"
                        >
                          <div className="w-8 h-8 rounded-lg gh-surface flex items-center justify-center text-[var(--text-muted)] group-hover:text-[var(--text)] shrink-0 transition">
                            {repo.private ? <Lock className="w-4 h-4" /> : <Globe className="w-4 h-4" />}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-medium text-[var(--text)] truncate">{repo.name}</span>
                              {activeRepo === repo.full_name && (
                                <span className="text-[10px] font-mono gh-text-success shrink-0">Aktywne</span>
                              )}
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
                              className={`w-full text-left px-3 py-2.5 md:py-2 rounded-lg transition flex items-center gap-2 text-xs font-medium ${
                                activeFile?.sha === item.sha
                                  ? "gh-surface-active text-[var(--text)] border"
                                  : "gh-surface-hover text-[var(--text-muted)] hover:text-[var(--text)] border border-transparent"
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

              {/* Account Switch & Logout Footer */}
              <div className="p-3 border-t border-[var(--border)] flex items-center justify-between text-xs bg-[var(--bg-sidebar)] gap-2">
                <span className="text-[var(--text-muted)] truncate min-w-0">
                  {connectedLogin ? `@${connectedLogin}` : "Połączono"}
                </span>
                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setSwitchingAccount(true);
                      setError(null);
                    }}
                    className="text-[var(--accent)] hover:underline transition font-medium flex items-center gap-1 py-1"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Zmień konto</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveToken("")}
                    className="gh-text-danger hover:underline transition font-medium py-1"
                  >
                    Wyloguj
                  </button>
                </div>
              </div>

            </div>

            {/* Main Content / Editor area */}
            <div className={`flex-1 min-w-0 flex-col bg-[var(--bg)] ${activeFile ? "flex" : "hidden md:flex"}`}>
              {selectedRepo ? (
                activeFile ? (
                  <div className="flex-1 flex flex-col overflow-hidden">
                    {/* File Header */}
                    <div className="px-3 sm:px-6 py-2.5 sm:py-3 border-b border-[var(--border)] bg-[var(--bg-sidebar)] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={() => setActiveFile(null)}
                          className="md:hidden p-1.5 rounded-lg gh-surface gh-surface-hover text-[var(--text)] border border-[var(--border)] shrink-0"
                          aria-label="Wróć do listy plików"
                          title="Wróć do plików"
                        >
                          <ArrowLeft className="w-4 h-4" />
                        </button>
                        {getFileIcon(activeFile.name, activeFile.type)}
                        <div className="min-w-0 flex items-baseline gap-2">
                          <span className="text-xs font-mono font-medium text-[var(--text)] truncate">
                            {activeFile.path}
                          </span>
                          <span className="text-[10px] text-[var(--text-muted)] font-mono shrink-0">
                            ({activeFile.size} B)
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <input
                          type="text"
                          placeholder="Opis commitu..."
                          value={commitMsg}
                          onChange={(e) => setCommitMsg(e.target.value)}
                          className="bg-[var(--bg-input)] border border-[var(--border)] rounded-lg px-3 py-1.5 text-xs text-[var(--text)] flex-1 sm:flex-initial sm:w-52 md:w-60 min-w-[140px] focus:outline-none focus:border-[var(--accent)] font-mono"
                        />
                        {onOpenArtifact && (activeFilePreviewable || activeFileIsTest) && (
                          <button
                            type="button"
                            onClick={() => {
                              onOpenArtifact({
                                id: `gh-${selectedRepo.full_name}-${activeFile.path}`,
                                title: activeFile.path,
                                lang: activeFileExt || "kod",
                                code: fileContent,
                                mode: activeFileIsTest ? "test" : "preview",
                              });
                              onClose();
                            }}
                            className="px-3 py-1.5 rounded-lg gh-surface gh-surface-hover text-[var(--text)] text-xs font-medium flex items-center gap-1.5 transition border border-[var(--border)]"
                          >
                            {activeFileIsTest ? <FlaskConical className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                            <span>{activeFileIsTest ? "Uruchom testy" : "Podgląd HTML"}</span>
                          </button>
                        )}
                        {onSendFileToChat && (
                          <button
                            type="button"
                            onClick={() => {
                              onSendFileToChat(selectedRepo.full_name, activeFile.path, fileContent);
                              onClose();
                            }}
                            className="px-3 py-1.5 rounded-lg gh-surface gh-surface-hover text-[var(--text)] text-xs font-medium flex items-center gap-1.5 transition border border-[var(--border)]"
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
                          className="p-1.5 rounded-lg gh-surface gh-surface-hover text-[var(--text-muted)] hover:text-[var(--text)] transition border border-[var(--border)]"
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
                          className="w-full h-full bg-[var(--bg)] text-[var(--text)] font-mono text-xs p-3 sm:p-6 resize-none focus:outline-none leading-relaxed"
                          spellCheck={false}
                        />
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center text-[var(--text-muted)] p-8 text-center bg-[var(--bg)]">
                    <div className="w-12 h-12 rounded-2xl gh-surface text-[var(--text)] flex items-center justify-center border border-[var(--border)] mb-3">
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
                              ? "gh-alert-success"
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
                        className="px-4 py-2 rounded-xl gh-surface gh-surface-hover text-[var(--text)] text-xs font-medium flex items-center gap-2 transition border border-[var(--border)]"
                      >
                        <ExternalLink className="w-4 h-4" /> Otwórz w GitHub
                      </a>
                    </div>
                  </div>
                )
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-[var(--text-muted)] p-8 text-center bg-[var(--bg)]">
                  <div className="w-16 h-16 rounded-2xl gh-surface text-[var(--text)] flex items-center justify-center border border-[var(--border)] mb-3">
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
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4 animate-fadeIn">
          <div className="bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-2xl w-full max-w-md p-5 sm:p-6 shadow-2xl text-[var(--text)]">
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
                  className="px-4 py-2 rounded-xl gh-surface gh-surface-hover text-[var(--text-muted)] hover:text-[var(--text)] text-xs font-medium transition border border-[var(--border)]"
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
