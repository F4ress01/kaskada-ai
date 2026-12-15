import { useContext, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  GitCommit,
  Github,
  Loader2,
  Play,
  Zap,
} from "lucide-react";
import {
  applyCommit,
  getStoredGitHubToken,
  previewCommit,
  subscribeGitHubTokenChange,
  type CommitPreview,
  type GitHubActionResult,
} from "../services/githubService";
import { collapseDiff, diffLines } from "../utils/diff";
import { buildGitHubActionKey, type BatchGitHubWriteItem } from "../utils/githubActions";
import { RepoFileContext } from "./RepoFileContext";

interface GitHubBatchBarProps {
  items: BatchGitHubWriteItem[];
  messageId?: string;
  onOpenConnectModal?: () => void;
}

export function GitHubBatchBar({ items, messageId, onOpenConnectModal }: GitHubBatchBarProps) {
  const repoCtx = useContext(RepoFileContext);
  const [token, setToken] = useState(() => getStoredGitHubToken());
  const itemIdsKey = useMemo(() => items.map((it) => it.id).join("|"), [items]);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(items.map((it) => it.id)));
  const [branchDraft, setBranchDraft] = useState("");
  const [previews, setPreviews] = useState<Record<string, CommitPreview>>({});
  const [results, setResults] = useState<Record<string, GitHubActionResult>>({});
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return subscribeGitHubTokenChange(() => {
      setToken(getStoredGitHubToken());
    });
  }, []);

  useEffect(() => {
    setSelectedIds(new Set(items.map((it) => it.id)));
    setPreviews({});
    setResults({});
    setExpandedId(null);
    setError(null);
  }, [itemIdsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedItems = useMemo(
    () => items.filter((it) => selectedIds.has(it.id)),
    [items, selectedIds]
  );

  const getItemAutoState = (item: BatchGitHubWriteItem) =>
    repoCtx?.githubActionStates[buildGitHubActionKey(messageId, item.rawJson)];

  const getItemPreview = (item: BatchGitHubWriteItem): CommitPreview | undefined =>
    previews[item.id] ?? getItemAutoState(item)?.preview;

  const getItemResult = (item: BatchGitHubWriteItem): GitHubActionResult | undefined =>
    results[item.id] ?? getItemAutoState(item)?.result;

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const anyAutoRunning = items.some((it) => getItemAutoState(it)?.status === "running");
  const githubAutoApprove = Boolean(repoCtx?.githubAutoApprove);

  const allSelectedChecked =
    selectedItems.length > 0 &&
    selectedItems.every((it) => {
      const p = getItemPreview(it);
      return Boolean(p) && (!branchDraft.trim() || p!.branch === branchDraft.trim());
    });

  const hasClippedSelected = selectedItems.some((it) =>
    getItemPreview(it)?.after.includes("[...plik ucięty")
  );

  const directToDefault = selectedItems.some((it) => {
    const p = getItemPreview(it);
    return p && p.branch === p.defaultBranch;
  });

  const allDone =
    selectedItems.length > 0 && selectedItems.every((it) => getItemResult(it)?.success);

  const handleCheckAll = async () => {
    const activeToken = getStoredGitHubToken();
    if (!activeToken) {
      if (onOpenConnectModal) onOpenConnectModal();
      else setError("Połącz konto GitHub, aby sprawdzić zmiany.");
      return;
    }
    if (selectedItems.length === 0) return;

    setChecking(true);
    setError(null);
    try {
      const entries = await Promise.all(
        selectedItems.map(async (item) => {
          const prev = await previewCommit(
            activeToken,
            item.payload,
            branchDraft.trim() || undefined
          );
          return [item.id, prev] as const;
        })
      );
      setPreviews((cur) => {
        const next = { ...cur };
        for (const [id, prev] of entries) {
          next[id] = prev;
        }
        return next;
      });
      if (!branchDraft.trim() && entries[0]?.[1]?.branch) {
        setBranchDraft(entries[0][1].branch);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Nie udało się sprawdzić zmian.");
    } finally {
      setChecking(false);
    }
  };

  const handleApplySelected = async () => {
    const activeToken = getStoredGitHubToken();
    if (!activeToken) {
      if (onOpenConnectModal) onOpenConnectModal();
      else setError("Połącz konto GitHub.");
      return;
    }
    if (!allSelectedChecked || hasClippedSelected) return;

    setApplying(true);
    setError(null);
    const createdBranches = new Set<string>();
    let anyCommitted = false;

    try {
      for (const item of selectedItems) {
        if (getItemResult(item)?.success) continue;
        const preview = getItemPreview(item);
        if (!preview) continue;
        const branchKey = `${preview.owner}/${preview.repo}:${preview.branch}`;
        const res = await applyCommit(
          activeToken,
          {
            ...preview,
            branchExists: preview.branchExists || createdBranches.has(branchKey),
          },
          item.payload.message
        );
        createdBranches.add(branchKey);
        anyCommitted = true;
        setResults((prev) => ({ ...prev, [item.id]: res }));
      }
      if (anyCommitted) {
        repoCtx?.refreshRepoTree();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Błąd podczas grupowego commita.");
    } finally {
      setApplying(false);
    }
  };

  const handleApplyAllWithAutoPermission = async (enableAutoFirst: boolean) => {
    const activeToken = getStoredGitHubToken();
    if (!activeToken) {
      if (onOpenConnectModal) onOpenConnectModal();
      else setError("Połącz konto GitHub.");
      return;
    }
    if (selectedItems.length === 0) return;
    if (enableAutoFirst) {
      repoCtx?.setGithubAutoApprove(true);
    }

    setApplying(true);
    setError(null);
    const createdBranches = new Set<string>();
    let anyCommitted = false;

    try {
      for (const item of selectedItems) {
        if (getItemResult(item)?.success) continue;
        const existingPreview = getItemPreview(item);
        const preview =
          existingPreview && (!branchDraft.trim() || existingPreview.branch === branchDraft.trim())
            ? existingPreview
            : await previewCommit(activeToken, item.payload, branchDraft.trim() || undefined);

        setPreviews((prev) => ({ ...prev, [item.id]: preview }));
        if (preview.after.includes("[...plik ucięty")) {
          setError(`Plik ${item.payload.path} zawiera znacznik ucięcia — commit zablokowany.`);
          continue;
        }
        const branchKey = `${preview.owner}/${preview.repo}:${preview.branch}`;
        const res = await applyCommit(
          activeToken,
          {
            ...preview,
            branchExists: preview.branchExists || createdBranches.has(branchKey),
          },
          item.payload.message
        );
        createdBranches.add(branchKey);
        anyCommitted = true;
        setResults((prev) => ({ ...prev, [item.id]: res }));
      }
      if (anyCommitted) {
        repoCtx?.refreshRepoTree();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Błąd podczas grupowego commita.");
    } finally {
      setApplying(false);
    }
  };

  if (items.length < 2) return null;

  return (
    <div className="gh-batch-bar">
      <div className="gh-batch-head">
        <div className="gh-batch-title">
          <GitCommit className="w-4 h-4 gh-text-success shrink-0" />
          <span>Zestaw zmian GitHub ({items.length} plików)</span>
        </div>

        <div className="gh-batch-actions">
          {!token ? (
            <button
              type="button"
              onClick={() => onOpenConnectModal?.()}
              className="px-3 py-1.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium flex items-center gap-1.5 transition"
            >
              <Github className="w-3.5 h-3.5" />
              <span>Połącz z GitHub</span>
            </button>
          ) : anyAutoRunning ? (
            <span className="flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-lg gh-surface border border-[var(--border)]">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Wykonywanie automatyczne…</span>
            </span>
          ) : allDone ? (
            <span className="flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-lg gh-badge-commit">
              <Check className="w-3.5 h-3.5" />
              <span>Zatwierdzono wszystkie ({selectedItems.length})</span>
            </span>
          ) : (
            <>
              <button
                type="button"
                disabled={checking || applying || selectedItems.length === 0}
                onClick={() => void handleCheckAll()}
                className="px-3 py-1.5 rounded-xl gh-surface gh-surface-hover border border-[var(--border)] text-xs font-medium text-[var(--text)] flex items-center gap-1.5 transition disabled:opacity-50"
              >
                {checking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                <span>Sprawdź wybrane ({selectedItems.length})</span>
              </button>

              {allSelectedChecked ? (
                <button
                  type="button"
                  disabled={applying || checking || hasClippedSelected}
                  onClick={() => void handleApplySelected()}
                  className="px-3.5 py-1.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  {applying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>Zatwierdź wszystkie ({selectedItems.length})</span>
                </button>
              ) : githubAutoApprove ? (
                <button
                  type="button"
                  disabled={applying || checking || selectedItems.length === 0}
                  onClick={() => void handleApplyAllWithAutoPermission(false)}
                  className="px-3.5 py-1.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  {applying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>Zapisz wszystkie ({selectedItems.length})</span>
                </button>
              ) : null}

              {!githubAutoApprove && (
                <button
                  type="button"
                  disabled={applying || checking || selectedItems.length === 0 || hasClippedSelected}
                  onClick={() => void handleApplyAllWithAutoPermission(true)}
                  title="Zapisz wszystkie zmiany teraz i nie pytaj więcej o kolejne akcje GitHub"
                  className="px-3 py-1.5 rounded-xl gh-surface gh-surface-hover border border-[var(--border-strong)] text-xs font-medium text-[var(--text)] flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  <Zap className="w-3.5 h-3.5 gh-text-success" />
                  <span>Zatwierdź wszystkie i nie pytaj więcej</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {token && !allDone && (
        <label className="flex flex-wrap sm:flex-nowrap items-center gap-2 text-xs text-[var(--text-muted)]">
          <span className="shrink-0">Gałąź docelowa:</span>
          <input
            type="text"
            value={branchDraft}
            onChange={(e) => setBranchDraft(e.target.value)}
            placeholder="Domyślna gałąź robocza (kaskada/zmiany-...)"
            className="flex-1 min-w-[180px] bg-[var(--bg-input)] border border-[var(--border)] rounded-lg px-2.5 py-1 font-mono text-xs text-[var(--text)]"
          />
        </label>
      )}

      {directToDefault && (
        <p className="text-xs gh-text-warn">
          Uwaga: zmiany zostaną zapisane bezpośrednio na gałęzi domyślnej. Wpisz inną nazwę gałęzi, aby zapisać je osobno.
        </p>
      )}

      <div className="gh-batch-list">
        {items.map((item) => {
          const checked = selectedIds.has(item.id);
          const autoItem = getItemAutoState(item);
          const preview = getItemPreview(item);
          const res = getItemResult(item);
          const diff = preview ? diffLines(preview.before, preview.after) : null;
          const added = diff ? diff.filter((l) => l.type === "add").length : 0;
          const removed = diff ? diff.filter((l) => l.type === "del").length : 0;
          const isExpanded = expandedId === item.id;

          return (
            <div key={item.id} className="flex flex-col gap-1">
              <div className="gh-batch-item">
                <label className="gh-batch-item-left cursor-pointer">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={applying || anyAutoRunning || Boolean(res?.success)}
                    onChange={() => toggleItem(item.id)}
                  />
                  <span className="font-mono text-[var(--text)] truncate" title={item.payload.path}>
                    {item.payload.path}
                  </span>
                  <span className="text-[11px] font-mono text-[var(--text-muted)] shrink-0">
                    ({item.payload.repo})
                  </span>
                </label>

                <div className="flex items-center gap-2 shrink-0 text-xs font-mono">
                  {autoItem?.status === "running" && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--text-muted)]" />
                  )}
                  {preview && (
                    <>
                      <span className="gh-text-success">+{added}</span>
                      <span className="gh-text-danger">-{removed}</span>
                      <button
                        type="button"
                        onClick={() => setExpandedId((cur) => (cur === item.id ? null : item.id))}
                        className="p-1 rounded gh-surface-hover text-[var(--text-muted)] hover:text-[var(--text)]"
                        aria-label="Pokaż diff"
                      >
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                    </>
                  )}
                  {res?.success && res.url && (
                    <a
                      href={res.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 gh-text-success hover:underline"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>

              {isExpanded && preview && diff && (
                <pre className="text-xs font-mono max-h-56 overflow-auto rounded-lg bg-[var(--bg)] border border-[var(--border)] p-2.5">
                  {preview.before === preview.after
                    ? "Brak różnic."
                    : collapseDiff(diff).map((line, idx) => (
                        <div
                          key={idx}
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
              )}
            </div>
          );
        })}
      </div>

      {error && (
        <div className="flex items-start gap-2 p-2.5 rounded-xl gh-alert-danger text-xs">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
