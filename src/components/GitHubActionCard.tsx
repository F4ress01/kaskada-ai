import { useContext, useEffect, useState } from "react";
import { collapseDiff, diffLines } from "../utils/diff";
import { RepoFileContext } from "./RepoFileContext";
import {
  GitCommit,
  GitPullRequest,
  GitBranch,
  FileCode,
  ExternalLink,
  Loader2,
  Check,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Github,
  Play,
  Send,
  Zap,
} from "lucide-react";
import { buildGitHubActionKey } from "../utils/githubActions";
import {
  applyCommit,
  executeGitHubAction,
  getStoredGitHubToken,
  previewBranch,
  previewCommit,
  previewPullRequest,
  subscribeGitHubTokenChange,
  type BranchPreview,
  type CommitPreview,
  type GitHubActionPayload,
  type GitHubActionResult,
  type PullRequestPreview,
} from "../services/githubService";

interface GitHubActionCardProps {
  payload: GitHubActionPayload;
  rawJson: string;
  messageId?: string;
  onOpenConnectModal?: () => void;
}

export function GitHubActionCard({
  payload,
  rawJson,
  messageId,
  onOpenConnectModal,
}: GitHubActionCardProps) {
  const [token, setToken] = useState(() => getStoredGitHubToken());
  const [executing, setExecuting] = useState(false);
  const [result, setResult] = useState<GitHubActionResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);

  const [preview, setPreview] = useState<CommitPreview | null>(null);
  const [branchDraft, setBranchDraft] = useState("");

  const [branchPreview, setBranchPreview] = useState<BranchPreview | null>(null);
  const [newBranchDraft, setNewBranchDraft] = useState("");
  const [fromBranchDraft, setFromBranchDraft] = useState("");

  const [prPreview, setPrPreview] = useState<PullRequestPreview | null>(null);
  const [prTitleDraft, setPrTitleDraft] = useState("");
  const [prBodyDraft, setPrBodyDraft] = useState("");
  const [prHeadDraft, setPrHeadDraft] = useState("");
  const [prBaseDraft, setPrBaseDraft] = useState("");

  const [notice, setNotice] = useState("");
  const [sentToAi, setSentToAi] = useState(false);
  const repoCtx = useContext(RepoFileContext);
  const actionKey = buildGitHubActionKey(messageId, rawJson);
  const autoState = repoCtx?.githubActionStates[actionKey];
  const githubAutoApprove = Boolean(repoCtx?.githubAutoApprove);
  const effectiveExecuting = executing || autoState?.status === "running";
  const effectiveResult = result ?? autoState?.result ?? null;
  const effectivePreview = preview ?? autoState?.preview ?? null;
  const effectiveError = error ?? autoState?.error ?? null;

  const action = payload.action?.toLowerCase();
  const isCommit = action === "commit" || action === "create_file" || action === "edit_file";
  const isBranch = action === "create_branch";
  const isPr = action === "pull_request";

  useEffect(() => {
    return subscribeGitHubTokenChange(() => {
      setToken(getStoredGitHubToken());
    });
  }, []);

  useEffect(() => {
    setPreview(null);
    setBranchPreview(null);
    setPrPreview(null);
    setResult(null);
    setError(null);
    setNotice("");
    setSentToAi(false);
  }, [rawJson]);

  const run = async (work: () => Promise<void>) => {
    const activeToken = getStoredGitHubToken();
    if (!activeToken) {
      if (onOpenConnectModal) onOpenConnectModal();
      else setError("Połącz konto GitHub w ustawieniach lub panelu bocznym.");
      return;
    }
    setExecuting(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Wystąpił błąd podczas wykonywania akcji na GitHubie.");
    } finally {
      setExecuting(false);
    }
  };

  const loadCommitPreview = (branch?: string) =>
    run(async () => {
      const next = await previewCommit(getStoredGitHubToken(), payload, branch);
      setPreview(next);
      setBranchDraft(next.branch);
    });

  const loadBranchPreview = (branch?: string, fromBranch?: string) =>
    run(async () => {
      const next = await previewBranch(getStoredGitHubToken(), payload, branch, fromBranch);
      setBranchPreview(next);
      setNewBranchDraft(next.branch);
      setFromBranchDraft(next.fromBranch);
    });

  const loadPrPreview = (overrides?: { title?: string; body?: string; head?: string; base?: string }) =>
    run(async () => {
      const next = await previewPullRequest(getStoredGitHubToken(), payload, overrides);
      setPrPreview(next);
      setPrTitleDraft(next.title);
      setPrBodyDraft(next.body);
      setPrHeadDraft(next.head);
      setPrBaseDraft(next.base);
    });

  const needsCommitPreview = isCommit && (!preview || branchDraft.trim() !== preview.branch);
  const needsBranchPreview =
    isBranch &&
    (!branchPreview ||
      newBranchDraft.trim() !== branchPreview.branch ||
      fromBranchDraft.trim() !== branchPreview.fromBranch);
  const needsPrPreview =
    isPr &&
    (!prPreview ||
      prHeadDraft.trim() !== prPreview.head ||
      prBaseDraft.trim() !== prPreview.base);
  const needsPreview = needsCommitPreview || needsBranchPreview || needsPrPreview;

  const executeFullActionImmediately = (enableAutoPermission: boolean) => {
    const activeToken = getStoredGitHubToken();
    if (!activeToken) {
      if (onOpenConnectModal) onOpenConnectModal();
      else setError("Połącz konto GitHub w ustawieniach lub panelu bocznym.");
      return;
    }
    if (enableAutoPermission) {
      repoCtx?.setGithubAutoApprove(true);
    }

    return run(async () => {
      if (isCommit) {
        const targetPreview =
          !needsCommitPreview && preview
            ? preview
            : await previewCommit(activeToken, payload, branchDraft || undefined);
        setPreview(targetPreview);
        setBranchDraft(targetPreview.branch);
        if (targetPreview.after.includes("[...plik ucięty")) {
          setError("Treść zawiera znacznik ucięcia — commit zablokowany.");
          return;
        }
        const res = await applyCommit(activeToken, targetPreview, payload.message);
        setResult(res);
        if (res.success) {
          repoCtx?.refreshRepoTree();
        }
        return;
      }

      if (isBranch) {
        const targetPreview =
          !needsBranchPreview && branchPreview
            ? branchPreview
            : await previewBranch(
                activeToken,
                payload,
                newBranchDraft || undefined,
                fromBranchDraft || undefined
              );
        setBranchPreview(targetPreview);
        setNewBranchDraft(targetPreview.branch);
        setFromBranchDraft(targetPreview.fromBranch);
        if (targetPreview.branchExists || !targetPreview.fromBranchExists) {
          return;
        }
        const res = await executeGitHubAction(activeToken, {
          ...payload,
          branch: targetPreview.branch,
          fromBranch: targetPreview.fromBranch,
        });
        setResult(res);
        if (res.success) {
          repoCtx?.refreshRepoTree();
        }
        return;
      }

      if (isPr) {
        const targetPreview =
          !needsPrPreview && prPreview
            ? prPreview
            : await previewPullRequest(activeToken, payload, {
                title: prTitleDraft || undefined,
                body: prBodyDraft || undefined,
                head: prHeadDraft || undefined,
                base: prBaseDraft || undefined,
              });
        setPrPreview(targetPreview);
        setPrTitleDraft(targetPreview.title);
        setPrBodyDraft(targetPreview.body);
        setPrHeadDraft(targetPreview.head);
        setPrBaseDraft(targetPreview.base);
        if (
          !targetPreview.headExists ||
          !targetPreview.baseExists ||
          targetPreview.sameBranch ||
          !targetPreview.title.trim()
        ) {
          return;
        }
        const res = await executeGitHubAction(activeToken, {
          ...payload,
          title: targetPreview.title,
          body: targetPreview.body,
          head: targetPreview.head,
          base: targetPreview.base,
        });
        setResult(res);
        return;
      }

      const res = await executeGitHubAction(activeToken, payload);
      setResult(res);
      if (action === "read_file" && res.content !== undefined && payload.path) {
        if (enableAutoPermission && repoCtx?.sendRepoFileToAi) {
          const problem = repoCtx.sendRepoFileToAi(payload.path, res.content);
          if (problem) {
            repoCtx.addRepoFileAttachment?.(payload.path, res.content);
            setNotice(`Włączono automatyczne akcje GitHub. ${problem}`);
          } else {
            setSentToAi(true);
            setNotice(`Włączono automatyczne akcje GitHub i wysłano ${payload.path} do AI.`);
          }
        } else if (repoCtx?.addRepoFileAttachment) {
          setNotice(
            repoCtx.addRepoFileAttachment(payload.path, res.content) ??
              "Plik dodany do następnej wiadomości — możesz wysłać go od razu przyciskiem poniżej lub dopisać pytanie."
          );
        } else {
          setNotice("Plik odczytany. Możesz skopiować jego treść poniżej.");
        }
      }
    });
  };

  const handleExecute = () => {
    if (githubAutoApprove) {
      return executeFullActionImmediately(false);
    }
    const activeToken = getStoredGitHubToken();
    if (isCommit) {
      if (needsCommitPreview) return loadCommitPreview(branchDraft || undefined);
      return run(async () => {
        try {
          const res = await applyCommit(activeToken, preview!, payload.message);
          setResult(res);
          if (res.success) {
            repoCtx?.refreshRepoTree();
          }
        } catch (err) {
          setPreview(null);
          throw err;
        }
      });
    }

    if (isBranch) {
      if (needsBranchPreview) {
        return loadBranchPreview(newBranchDraft || undefined, fromBranchDraft || undefined);
      }
      return run(async () => {
        try {
          const res = await executeGitHubAction(activeToken, {
            ...payload,
            branch: branchPreview!.branch,
            fromBranch: branchPreview!.fromBranch,
          });
          setResult(res);
          if (res.success) {
            repoCtx?.refreshRepoTree();
          }
        } catch (err) {
          setBranchPreview(null);
          throw err;
        }
      });
    }

    if (isPr) {
      if (needsPrPreview) {
        return loadPrPreview({
          title: prTitleDraft || undefined,
          body: prBodyDraft || undefined,
          head: prHeadDraft || undefined,
          base: prBaseDraft || undefined,
        });
      }
      return run(async () => {
        try {
          const res = await executeGitHubAction(activeToken, {
            ...payload,
            title: prTitleDraft.trim() || prPreview!.title,
            body: prBodyDraft.trim() || prPreview!.body,
            head: prPreview!.head,
            base: prPreview!.base,
          });
          setResult(res);
        } catch (err) {
          setPrPreview(null);
          throw err;
        }
      });
    }

    return run(async () => {
      const res = await executeGitHubAction(activeToken, payload);
      setResult(res);
      if (action === "read_file" && res.content !== undefined && payload.path) {
        if (repoCtx?.addRepoFileAttachment) {
          setNotice(
            repoCtx.addRepoFileAttachment(payload.path, res.content) ??
              "Plik dodany do następnej wiadomości — możesz wysłać go od razu przyciskiem poniżej lub dopisać pytanie."
          );
        } else {
          setNotice("Plik odczytany. Możesz skopiować jego treść poniżej.");
        }
      }
    });
  };

  const openPullRequest = () =>
    run(async () => {
      if (!effectivePreview) return;
      const res = await executeGitHubAction(getStoredGitHubToken(), {
        action: "pull_request",
        repo: `${effectivePreview.owner}/${effectivePreview.repo}`,
        head: effectivePreview.branch,
        base: effectivePreview.defaultBranch,
        title: payload.message || `Aktualizacja ${effectivePreview.path}`,
      });
      setNotice(`${res.message} ${res.url ?? ""}`);
    });

  const handleSendReadFileToAi = () => {
    if (!payload.path || effectiveResult?.content === undefined || !repoCtx?.sendRepoFileToAi) return;
    const problem = repoCtx.sendRepoFileToAi(payload.path, effectiveResult.content);
    if (problem) {
      setError(problem);
    } else {
      setSentToAi(true);
      setNotice(`Wysłano plik ${payload.path} do analizy w bieżącym wątku.`);
    }
  };

  const diff = effectivePreview ? diffLines(effectivePreview.before, effectivePreview.after) : [];
  const removed = diff.filter((l) => l.type === "del").length;
  const beforeLines = effectivePreview?.before ? effectivePreview.before.split("\n").length : 0;
  const risky = beforeLines > 10 && removed / beforeLines > 0.3;
  const clipped = Boolean(effectivePreview?.after.includes("[...plik ucięty"));

  const branchBlocked = Boolean(
    isBranch &&
      branchPreview &&
      !needsBranchPreview &&
      (branchPreview.branchExists || !branchPreview.fromBranchExists)
  );
  const prBlocked = Boolean(
    isPr &&
      prPreview &&
      !needsPrPreview &&
      (!prPreview.headExists || !prPreview.baseExists || prPreview.sameBranch || !prTitleDraft.trim())
  );
  const commitBlocked = Boolean(isCommit && !needsCommitPreview && clipped);

  const getActionBadge = () => {
    switch (action) {
      case "commit":
      case "create_file":
      case "edit_file":
        return {
          icon: <GitCommit className="w-4 h-4 gh-text-success" />,
          label: action === "create_file" ? "Utworzenie pliku" : "Commit do repozytorium",
          tagColor: "gh-badge-commit",
        };
      case "pull_request":
        return {
          icon: <GitPullRequest className="w-4 h-4 gh-text-info" />,
          label: "Pull Request (PR)",
          tagColor: "gh-badge-pr",
        };
      case "create_branch":
        return {
          icon: <GitBranch className="w-4 h-4 gh-text-warn" />,
          label: "Nowa gałąź (Branch)",
          tagColor: "gh-badge-branch",
        };
      case "read_file":
        return {
          icon: <FileCode className="w-4 h-4 gh-text-info" />,
          label: "Odczyt pliku z repozytorium",
          tagColor: "gh-badge-read",
        };
      default:
        return {
          icon: <Github className="w-4 h-4 text-[var(--text-muted)]" />,
          label: "Akcja GitHub",
          tagColor: "gh-badge-default",
        };
    }
  };

  const badge = getActionBadge();

  return (
    <div className="my-3 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] overflow-hidden shadow-sm transition text-sm max-w-full">
      {/* Header bar */}
      <div className="px-3 sm:px-4 py-3 bg-[var(--bg-sidebar)] border-b border-[var(--border)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl gh-surface flex items-center justify-center border border-[var(--border)] shrink-0">
            {badge.icon}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-[var(--text)] text-xs tracking-wide">
                {badge.label}
              </span>
              <span className={`px-2 py-0.5 rounded text-[10px] font-mono ${badge.tagColor}`}>
                {payload.repo}
              </span>
            </div>
            {payload.path && (
              <p className="text-[11px] text-[var(--text-muted)] font-mono truncate mt-0.5">
                Plik: {payload.path} {payload.branch ? `(${payload.branch})` : ""}
              </p>
            )}
            {isBranch && (payload.branch || payload.head) && (
              <p className="text-[11px] text-[var(--text-muted)] font-mono truncate mt-0.5">
                Gałąź: {payload.branch || payload.head}
                {payload.fromBranch || payload.base ? ` (z ${payload.fromBranch || payload.base})` : ""}
              </p>
            )}
            {isPr && payload.title && (
              <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                PR: <span className="text-[var(--text)] font-medium">{payload.title}</span> ({payload.head || payload.branch || "gałąź"} → {payload.base || "domyślna"})
              </p>
            )}
          </div>
        </div>

        {/* Action Button */}
        <div className="w-full sm:w-auto shrink-0">
          {effectiveResult?.success ? (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-lg gh-badge-commit whitespace-nowrap">
                <Check className="w-3.5 h-3.5" />
                <span>{autoState?.status === "done" && !result ? "Wykonano automatycznie" : "Wykonano"}</span>
              </span>
              {action === "read_file" &&
                effectiveResult.content !== undefined &&
                payload.path &&
                repoCtx?.sendRepoFileToAi &&
                !(autoState?.status === "done" && !result) && (
                  <button
                    type="button"
                    onClick={handleSendReadFileToAi}
                    disabled={sentToAi}
                    className="px-3 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium flex items-center gap-1.5 transition disabled:opacity-60 whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{sentToAi ? "Wysłano do AI" : "Wyślij wczytany plik do AI"}</span>
                  </button>
                )}
              {effectiveResult.url && (
                <a
                  href={effectiveResult.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-lg gh-surface gh-surface-hover text-[var(--text)] text-xs font-medium flex items-center gap-1.5 transition border border-[var(--border)] whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Zobacz na GitHub
                </a>
              )}
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <button
                type="button"
                onClick={() => void handleExecute()}
                disabled={effectiveExecuting || commitBlocked || branchBlocked || prBlocked}
                className="w-full sm:w-auto px-4 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium flex items-center justify-center gap-1.5 transition shadow-sm disabled:opacity-50 whitespace-nowrap"
              >
                {effectiveExecuting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Wykonywanie...</span>
                  </>
                ) : !token ? (
                  <>
                    <Github className="w-3.5 h-3.5" />
                    <span>Połącz z GitHub</span>
                  </>
                ) : action === "read_file" ? (
                  <>
                    <FileCode className="w-3.5 h-3.5" />
                    <span>Wczytaj treść z GitHub</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>
                      {githubAutoApprove
                        ? "Wykonaj na GitHubie"
                        : needsPreview
                          ? isCommit
                            ? "Sprawdź zmiany"
                            : "Sprawdź szczegóły"
                          : isBranch
                            ? "Zatwierdź i utwórz gałąź"
                            : isPr
                              ? "Zatwierdź i utwórz PR"
                              : "Zatwierdź i wykonaj na GitHubie"}
                    </span>
                  </>
                )}
              </button>

              {token && !githubAutoApprove && !effectiveExecuting && (
                <button
                  type="button"
                  onClick={() => void executeFullActionImmediately(true)}
                  disabled={effectiveExecuting || commitBlocked || branchBlocked || prBlocked}
                  title="Wykonaj od razu i zezwól AI na kolejne operacje GitHub bez pytania"
                  className="w-full sm:w-auto px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 rounded-xl gh-surface gh-surface-hover border border-[var(--border-strong)] text-[var(--text)] text-xs font-medium flex items-center justify-center gap-1.5 transition disabled:opacity-50 whitespace-nowrap"
                >
                  <Zap className="w-3.5 h-3.5 gh-text-success" />
                  <span>{action === "read_file" ? "Wczytaj i nie pytaj więcej" : "Wykonaj i nie pytaj więcej"}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Body details */}
      <div className="p-3 sm:p-4 space-y-3">
        {payload.message && (
          <div className="text-xs">
            <span className="text-[var(--text-muted)]">Opis commita: </span>
            <span className="text-[var(--text)] font-mono gh-surface px-2 py-0.5 rounded border border-[var(--border)] break-all">
              {payload.message}
            </span>
          </div>
        )}

        {payload.body && !prPreview && (
          <div className="text-xs text-[var(--text-muted)] gh-surface p-2.5 rounded-xl border border-[var(--border)] leading-relaxed">
            {payload.body}
          </div>
        )}

        {/* Podgląd przed zatwierdzeniem commita */}
        {preview && !effectiveResult && (
          <div className="space-y-2">
            <label className="flex flex-wrap sm:flex-nowrap items-center gap-2 text-xs text-[var(--text-muted)]">
              <span className="shrink-0">Gałąź:</span>
              <input
                value={branchDraft}
                onChange={(e) => setBranchDraft(e.target.value)}
                className="flex-1 min-w-[140px] bg-[var(--bg-input)] border border-[var(--border)] rounded-lg px-2 py-1 font-mono text-[var(--text)]"
              />
              <span className="shrink-0">{preview.branchExists ? "istnieje" : "zostanie utworzona"}</span>
            </label>
            {preview.branch === preview.defaultBranch && (
              <p className="text-xs gh-text-warn">Uwaga: zapisujesz bezpośrednio na {preview.defaultBranch}.</p>
            )}
            {preview.differsFromDefault && (
              <p className="text-xs gh-text-warn">
                Na gałęzi {preview.branch} ten plik różni się już od {preview.defaultBranch}. Diff pokazuje zmiany względem {preview.branch}.
              </p>
            )}
            {risky && (
              <p className="text-xs gh-text-danger">
                Uwaga: ta zmiana usuwa {removed} z {beforeLines} linii. Sprawdź, czy model nie zgubił części pliku.
              </p>
            )}
            {clipped && (
              <p className="text-xs gh-text-danger">Treść zawiera znacznik ucięcia — commit zablokowany.</p>
            )}
            <pre className="text-xs font-mono max-h-72 overflow-auto rounded-xl bg-[var(--bg)] border border-[var(--border)] p-3">
              {preview.before === preview.after
                ? "Brak różnic."
                : collapseDiff(diff).map((line, i) => (
                    <div
                      key={i}
                      className={
                        line.type === "add"
                          ? "gh-text-success"
                          : line.type === "del"
                            ? "gh-text-danger"
                            : "text-[var(--text-muted)]"
                      }
                    >
                      {line.type === "add" ? "+ " : line.type === "del" ? "- " : "  "}
                      {line.text}
                    </div>
                  ))}
            </pre>
          </div>
        )}

        {/* Podgląd przed utworzeniem gałęzi */}
        {branchPreview && !effectiveResult && (
          <div className="space-y-2.5 rounded-xl bg-[var(--bg)] border border-[var(--border)] p-3 text-xs">
            <label className="flex flex-wrap sm:flex-nowrap items-center gap-2 text-[var(--text-muted)]">
              <span className="w-full sm:w-28 shrink-0">Nowa gałąź:</span>
              <input
                value={newBranchDraft}
                onChange={(e) => setNewBranchDraft(e.target.value)}
                className="flex-1 min-w-[140px] bg-[var(--bg-input)] border border-[var(--border)] rounded-lg px-2.5 py-1 font-mono text-[var(--text)]"
              />
              <span className="shrink-0">
                {branchPreview.branchExists ? "już istnieje" : "zostanie utworzona"}
              </span>
            </label>
            <label className="flex flex-wrap sm:flex-nowrap items-center gap-2 text-[var(--text-muted)]">
              <span className="w-full sm:w-28 shrink-0">Gałąź bazowa:</span>
              <input
                value={fromBranchDraft}
                onChange={(e) => setFromBranchDraft(e.target.value)}
                className="flex-1 min-w-[140px] bg-[var(--bg-input)] border border-[var(--border)] rounded-lg px-2.5 py-1 font-mono text-[var(--text)]"
              />
              <span className="shrink-0">
                {branchPreview.fromBranchExists ? "znaleziona" : "nie istnieje"}
              </span>
            </label>
            {branchPreview.branchExists && (
              <p className="gh-text-warn">
                Gałąź {branchPreview.branch} już istnieje. Podaj inną nazwę i sprawdź ponownie.
              </p>
            )}
            {!branchPreview.fromBranchExists && (
              <p className="gh-text-danger">
                Gałąź bazowa {branchPreview.fromBranch} nie istnieje w repozytorium. Zmień na {branchPreview.defaultBranch} i sprawdź ponownie.
              </p>
            )}
          </div>
        )}

        {/* Podgląd przed utworzeniem Pull Requesta */}
        {prPreview && !effectiveResult && (
          <div className="space-y-2.5 rounded-xl bg-[var(--bg)] border border-[var(--border)] p-3 text-xs">
            <label className="block space-y-1 text-[var(--text-muted)]">
              <span>Tytuł Pull Requesta:</span>
              <input
                value={prTitleDraft}
                onChange={(e) => setPrTitleDraft(e.target.value)}
                className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded-lg px-2.5 py-1.5 text-[var(--text)]"
              />
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="block space-y-1 text-[var(--text-muted)]">
                <span>Gałąź ze zmianami (head):</span>
                <input
                  value={prHeadDraft}
                  onChange={(e) => setPrHeadDraft(e.target.value)}
                  className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded-lg px-2.5 py-1 font-mono text-[var(--text)]"
                />
                <span className="block text-[11px]">
                  {prPreview.headExists ? "Istnieje na GitHubie" : "Brak gałęzi na GitHubie"}
                </span>
              </label>
              <label className="block space-y-1 text-[var(--text-muted)]">
                <span>Gałąź docelowa (base):</span>
                <input
                  value={prBaseDraft}
                  onChange={(e) => setPrBaseDraft(e.target.value)}
                  className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded-lg px-2.5 py-1 font-mono text-[var(--text)]"
                />
                <span className="block text-[11px]">
                  {prPreview.baseExists ? "Istnieje na GitHubie" : "Brak gałęzi na GitHubie"}
                </span>
              </label>
            </div>
            <label className="block space-y-1 text-[var(--text-muted)]">
              <span>Opis PR:</span>
              <textarea
                rows={2}
                value={prBodyDraft}
                onChange={(e) => setPrBodyDraft(e.target.value)}
                className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded-lg px-2.5 py-1.5 text-[var(--text)] resize-y"
              />
            </label>
            {!prPreview.headExists && (
              <p className="gh-text-danger">
                Gałąź źródłowa {prPreview.head} nie istnieje jeszcze na GitHubie — najpierw utwórz gałąź lub zatwierdź commit.
              </p>
            )}
            {!prPreview.baseExists && (
              <p className="gh-text-danger">
                Gałąź docelowa {prPreview.base} nie istnieje — użyj np. {prPreview.defaultBranch}.
              </p>
            )}
            {prPreview.sameBranch && (
              <p className="gh-text-warn">
                Gałąź źródłowa i docelowa są takie same ({prPreview.head}). Wskaż różne gałęzie.
              </p>
            )}
          </div>
        )}

        {effectiveResult?.success && effectivePreview && effectivePreview.branch !== effectivePreview.defaultBranch && (
          <button
            type="button"
            onClick={() => void openPullRequest()}
            disabled={effectiveExecuting}
            className="text-xs underline text-[var(--text)] disabled:opacity-50"
          >
            Utwórz Pull Request z gałęzi {effectivePreview.branch}
          </button>
        )}

        {notice && <p className="text-xs text-[var(--text-muted)] break-words">{notice}</p>}

        {/* Error message */}
        {effectiveError && (
          <div className="flex items-start gap-2 p-3 rounded-xl gh-alert-danger text-xs">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-medium">Błąd operacji GitHub:</p>
              <p className="opacity-90 mt-0.5">{effectiveError}</p>
            </div>
          </div>
        )}

        {/* Fetched file content */}
        {effectiveResult?.content !== undefined && (
          <div className="rounded-xl bg-[var(--bg)] border border-[var(--border)] p-3">
            <div className="flex items-center justify-between text-xs font-mono text-[var(--text-muted)] mb-2 pb-1 border-b border-[var(--border)]">
              <span>Zawartość pliku ({effectiveResult.content.length} znaków):</span>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(effectiveResult.content || "");
                }}
                className="hover:text-[var(--text)] transition flex items-center gap-1"
              >
                <span>Kopiuj</span>
              </button>
            </div>
            <pre className="text-xs font-mono text-[var(--text)] leading-relaxed max-h-72 overflow-y-auto">
              <code>{effectiveResult.content}</code>
            </pre>
          </div>
        )}

        {/* Code preview accordion */}
        {payload.content !== undefined && (
          <div>
            <button
              type="button"
              onClick={() => setShowCode(!showCode)}
              className="text-xs text-[var(--text-muted)] hover:text-[var(--text)] flex items-center gap-1.5 font-mono py-1 transition"
            >
              <FileCode className="w-3.5 h-3.5" />
              <span>{showCode ? "Ukryj podgląd zmian w pliku" : "Pokaż podgląd zmian w pliku"}</span>
              {showCode ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>

            {showCode && (
              <div className="mt-2 rounded-xl bg-[var(--bg)] border border-[var(--border)] p-3 overflow-x-auto max-h-72">
                <pre className="text-xs font-mono text-[var(--text)] leading-relaxed">
                  <code>{payload.content}</code>
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
