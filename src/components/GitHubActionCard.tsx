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
} from "lucide-react";
import {
  applyCommit,
  executeGitHubAction,
  getStoredGitHubToken,
  previewCommit,
  type CommitPreview,
  type GitHubActionPayload,
  type GitHubActionResult,
} from "../services/githubService";

interface GitHubActionCardProps {
  payload: GitHubActionPayload;
  rawJson: string;
  onOpenConnectModal?: () => void;
}

export function GitHubActionCard({ payload, rawJson, onOpenConnectModal }: GitHubActionCardProps) {
  const [executing, setExecuting] = useState(false);
  const [result, setResult] = useState<GitHubActionResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);

  const [preview, setPreview] = useState<CommitPreview | null>(null);
  const [branchDraft, setBranchDraft] = useState("");
  const [notice, setNotice] = useState("");
  const addRepoFile = useContext(RepoFileContext);

  const token = getStoredGitHubToken();
  const action = payload.action?.toLowerCase();
  const isCommit = action === "commit" || action === "create_file" || action === "edit_file";

  useEffect(() => {
    setPreview(null);
    setResult(null);
    setError(null);
    setNotice("");
  }, [rawJson]);

  const run = async (work: () => Promise<void>) => {
    if (!token) {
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

  const loadPreview = (branch?: string) =>
    run(async () => {
      const next = await previewCommit(token, payload, branch);
      setPreview(next);
      setBranchDraft(next.branch);
    });

  const handleExecute = () => {
    if (isCommit) {
      if (!preview || branchDraft.trim() !== preview.branch) return loadPreview(branchDraft);
      return run(async () => {
        try {
          setResult(await applyCommit(token, preview, payload.message));
        } catch (err) {
          setPreview(null); // gałąź mogła już powstać, a plik się zmienić — wczytaj od nowa
          throw err;
        }
      });
    }
    return run(async () => {
      const res = await executeGitHubAction(token, payload);
      setResult(res);
      if (action === "read_file" && res.content !== undefined && payload.path && addRepoFile) {
        setNotice(
          addRepoFile(payload.path, res.content) ??
            "Plik dodany do następnej wiadomości — wyślij ją, aby model zobaczył treść."
        );
      }
    });
  };

  const openPullRequest = () =>
    run(async () => {
      if (!preview) return;
      const res = await executeGitHubAction(token, {
        action: "pull_request",
        repo: `${preview.owner}/${preview.repo}`,
        head: preview.branch,
        base: preview.defaultBranch,
        title: payload.message || `Aktualizacja ${preview.path}`,
      });
      setNotice(`${res.message} ${res.url ?? ""}`);
    });

  const diff = preview ? diffLines(preview.before, preview.after) : [];
  const removed = diff.filter((l) => l.type === "del").length;
  const beforeLines = preview?.before ? preview.before.split("\n").length : 0;
  const risky = beforeLines > 10 && removed / beforeLines > 0.3;
  const clipped = Boolean(preview?.after.includes("[...plik ucięty"));
  const needsPreview = isCommit && (!preview || branchDraft.trim() !== preview.branch);

  const getActionBadge = () => {
    switch (payload.action?.toLowerCase()) {
      case "commit":
      case "create_file":
      case "edit_file":
        return {
          icon: <GitCommit className="w-4 h-4 text-emerald-400" />,
          label: payload.action === "create_file" ? "Utworzenie pliku" : "Commit do repozytorium",
          tagColor: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
        };
      case "pull_request":
        return {
          icon: <GitPullRequest className="w-4 h-4 text-sky-400" />,
          label: "Pull Request (PR)",
          tagColor: "bg-sky-500/10 text-sky-400 border-sky-500/20",
        };
      case "create_branch":
        return {
          icon: <GitBranch className="w-4 h-4 text-amber-400" />,
          label: "Nowa gałąź (Branch)",
          tagColor: "bg-amber-500/10 text-amber-400 border-amber-500/20",
        };
      case "read_file":
        return {
          icon: <FileCode className="w-4 h-4 text-sky-400" />,
          label: "Odczyt pliku z repozytorium",
          tagColor: "bg-sky-500/10 text-sky-400 border-sky-500/20",
        };
      default:
        return {
          icon: <Github className="w-4 h-4 text-gray-300" />,
          label: "Akcja GitHub",
          tagColor: "bg-white/5 text-gray-300 border-white/10",
        };
    }
  };

  const badge = getActionBadge();

  return (
    <div className="my-3 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] overflow-hidden shadow-lg transition text-sm">
      {/* Header bar */}
      <div className="px-4 py-3 bg-[var(--bg-sidebar)] border-b border-[var(--border)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-white/5 flex items-center justify-center border border-[var(--border)] shrink-0">
            {badge.icon}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-[var(--text)] text-xs tracking-wide">
                {badge.label}
              </span>
              <span className={`px-2 py-0.5 rounded text-[10px] font-mono border ${badge.tagColor}`}>
                {payload.repo}
              </span>
            </div>
            {payload.path && (
              <p className="text-[11px] text-[var(--text-muted)] font-mono truncate mt-0.5">
                Plik: {payload.path} {payload.branch ? `(${payload.branch})` : ""}
              </p>
            )}
            {payload.title && (
              <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                PR: <span className="text-[var(--text)] font-medium">{payload.title}</span> ({payload.head || "branch"} → {payload.base || "main"})
              </p>
            )}
          </div>
        </div>

        {/* Action Button */}
        <div className="shrink-0">
          {result?.success ? (
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1 text-emerald-400 text-xs font-medium bg-emerald-500/10 px-2.5 py-1 rounded-lg border border-emerald-500/20">
                <Check className="w-3.5 h-3.5" /> Wykonano
              </span>
              {result.url && (
                <a
                  href={result.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-[var(--text)] text-xs font-medium flex items-center gap-1.5 transition border border-[var(--border)]"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Zobacz na GitHub
                </a>
              )}
            </div>
          ) : (
            <button
              onClick={() => void handleExecute()}
              disabled={executing || (!needsPreview && clipped)}
              className="px-4 py-1.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium flex items-center gap-1.5 transition shadow-sm disabled:opacity-50"
            >
              {executing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Wykonywanie...</span>
                </>
              ) : !token ? (
                <>
                  <Github className="w-3.5 h-3.5" />
                  <span>Połącz z GitHub</span>
                </>
              ) : payload.action === "read_file" ? (
                <>
                  <FileCode className="w-3.5 h-3.5" />
                  <span>Wczytaj treść z GitHub</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>
                    {needsPreview ? "Sprawdź zmiany" : "Zatwierdź i wykonaj na GitHubie"}
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Body details */}
      <div className="p-4 space-y-3">
        {payload.message && (
          <div className="text-xs">
            <span className="text-[var(--text-muted)]">Opis commita: </span>
            <span className="text-[var(--text)] font-mono bg-white/5 px-2 py-0.5 rounded border border-[var(--border)]">
              {payload.message}
            </span>
          </div>
        )}

        {payload.body && (
          <div className="text-xs text-[var(--text-muted)] bg-white/5 p-2.5 rounded-xl border border-[var(--border)] leading-relaxed">
            {payload.body}
          </div>
        )}

        {preview && !result && (
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
              <span className="shrink-0">Gałąź:</span>
              <input
                value={branchDraft}
                onChange={(e) => setBranchDraft(e.target.value)}
                className="flex-1 min-w-0 bg-[var(--bg-input)] border border-[var(--border)] rounded-lg px-2 py-1 font-mono text-[var(--text)]"
              />
              <span className="shrink-0">{preview.branchExists ? "istnieje" : "zostanie utworzona"}</span>
            </label>
            {preview.branch === preview.defaultBranch && (
              <p className="text-xs text-amber-400">Uwaga: zapisujesz bezpośrednio na {preview.defaultBranch}.</p>
            )}
            {preview.differsFromDefault && (
              <p className="text-xs text-amber-400">
                Na gałęzi {preview.branch} ten plik różni się już od {preview.defaultBranch}. Diff pokazuje zmiany względem {preview.branch}.
              </p>
            )}
            {risky && (
              <p className="text-xs text-red-300">
                Uwaga: ta zmiana usuwa {removed} z {beforeLines} linii. Sprawdź, czy model nie zgubił części pliku.
              </p>
            )}
            {clipped && (
              <p className="text-xs text-red-300">Treść zawiera znacznik ucięcia — commit zablokowany.</p>
            )}
            <pre className="text-xs font-mono max-h-72 overflow-auto rounded-xl bg-[var(--bg)] border border-[var(--border)] p-3">
              {preview.before === preview.after
                ? "Brak różnic."
                : collapseDiff(diff).map((line, i) => (
                    <div
                      key={i}
                      className={
                        line.type === "add"
                          ? "text-emerald-400"
                          : line.type === "del"
                            ? "text-red-400"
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

        {result?.success && preview && preview.branch !== preview.defaultBranch && (
          <button
            type="button"
            onClick={() => void openPullRequest()}
            disabled={executing}
            className="text-xs underline text-[var(--text)] disabled:opacity-50"
          >
            Utwórz Pull Request z gałęzi {preview.branch}
          </button>
        )}

        {notice && <p className="text-xs text-[var(--text-muted)] break-words">{notice}</p>}

        {/* Error message */}
        {error && (
          <div className="flex items-start gap-2 p-3 rounded-xl bg-red-950/40 border border-red-800/40 text-xs text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
            <div className="flex-1">
              <p className="font-medium">Błąd operacji GitHub:</p>
              <p className="opacity-90 mt-0.5">{error}</p>
            </div>
          </div>
        )}

        {/* Fetched file content */}
        {result?.content !== undefined && (
          <div className="rounded-xl bg-[var(--bg)] border border-[var(--border)] p-3">
            <div className="flex items-center justify-between text-xs font-mono text-[var(--text-muted)] mb-2 pb-1 border-b border-[var(--border)]">
              <span>Zawartość pliku ({result.content.length} znaków):</span>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(result.content || "");
                }}
                className="hover:text-white transition flex items-center gap-1"
              >
                <span>Kopiuj</span>
              </button>
            </div>
            <pre className="text-xs font-mono text-[var(--text)] leading-relaxed max-h-72 overflow-y-auto">
              <code>{result.content}</code>
            </pre>
          </div>
        )}

        {/* Code preview accordion */}
        {payload.content !== undefined && (
          <div>
            <button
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
