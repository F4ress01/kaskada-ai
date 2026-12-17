import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, ChevronDown, ExternalLink, GitPullRequest, Github, Loader2 } from "lucide-react";
import {
  applyCommit,
  createPullRequest,
  getStoredGitHubToken,
  previewCommit,
  subscribeGitHubTokenChange,
  suggestBranchName,
  fetchCiStatus,
  formatCiReport,
  type CiStatus,
  type CommitPreview,
} from "../services/githubService";
import { sendToChat } from "../ui3/bus";
import { collapseDiff, diffLines } from "../utils/diff";
import { buildGitHubActionKey, type BatchGitHubWriteItem } from "../utils/githubActions";
import { RepoFileContext } from "./RepoFileContext";

const STORE_KEY = "kaskada_tasks_v1";
const MAX_STORED = 200;

interface StoredTask {
  status: "done" | "discarded";
  branch?: string;
  prUrl?: string;
  prNumber?: number;
  commits?: number;
  owner?: string;
  repo?: string;
  at: number;
}

function loadStore(): Record<string, StoredTask> {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || "{}") as Record<string, StoredTask>;
  } catch {
    return {};
  }
}

function saveTask(key: string, task: StoredTask): void {
  try {
    const all = loadStore();
    all[key] = task;
    const keys = Object.keys(all);
    if (keys.length > MAX_STORED) {
      keys.sort((a, b) => all[a].at - all[b].at).slice(0, keys.length - MAX_STORED).forEach((k) => delete all[k]);
    }
    localStorage.setItem(STORE_KEY, JSON.stringify(all));
  } catch {
    // brak miejsca / zablokowany storage — karta po prostu nie zapamięta wyniku
  }
}

/** Sprawdza wyniki CI dla gałęzi i pozwala odesłać błędy modelowi do poprawy. */
function CiChecks({ owner, repo, branch }: { owner: string; repo: string; branch: string }) {
  const [status, setStatus] = useState<CiStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const check = async () => {
    setBusy(true);
    setErr("");
    try {
      setStatus(await fetchCiStatus(getStoredGitHubToken(), owner, repo, branch));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Błąd pobierania CI.");
    } finally {
      setBusy(false);
    }
  };
  const label = !status ? "" : status.state === "success" ? "CI przechodzi" : status.state === "failure" ? "CI nie przechodzi" : status.state === "pending" ? "CI w toku" : "Brak kontroli CI";
  return (
    <div className="k-task-ci">
      <button type="button" className="k-btn" disabled={busy} onClick={() => void check()}>
        {busy ? <Loader2 size={13} className="k-spin" /> : null} {status ? "Odśwież CI" : "Sprawdź CI"}
      </button>
      {status && <span className={`k-ci k-ci-${status.state}`}>{label}</span>}
      {status?.state === "failure" && (
        <button type="button" className="k-btn is-primary" onClick={() => sendToChat(`${formatCiReport(branch, status)}\n\nPopraw kod tak, aby kontrole CI przechodziły.`)}>
          Popraw błędy CI
        </button>
      )}
      {err && <span className="k-task-error">{err}</span>}
    </div>
  );
}

function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** Ostatnia wersja pliku wygrywa, gdy model wyśle ten sam plik kilka razy. */
export function dedupeWrites(items: BatchGitHubWriteItem[]): BatchGitHubWriteItem[] {
  const map = new Map<string, BatchGitHubWriteItem>();
  for (const it of items) map.set(`${it.payload.repo}::${it.payload.path}`, it);
  return [...map.values()];
}

export function countChanges(before: string, after: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diffLines(before, after)) {
    if (line.type === "add") added++;
    else if (line.type === "del") removed++;
  }
  return { added, removed };
}

export function buildPrText(items: BatchGitHubWriteItem[]): { title: string; body: string } {
  const messages = items.map((it) => it.payload.message?.trim()).filter((m): m is string => Boolean(m));
  const first = messages[0]?.split("\n")[0]?.slice(0, 120);
  const title = first || `Zmiany z Kaskada AI (${items.length} ${items.length === 1 ? "plik" : "plików"})`;
  const lines = items.map((it) => `- \`${it.payload.path}\`${it.payload.message ? ` — ${it.payload.message.split("\n")[0]}` : ""}`);
  return { title, body: `Zmiany przygotowane w Kaskada AI.\n\n${lines.join("\n")}` };
}

interface Props {
  items: BatchGitHubWriteItem[];
  messageId?: string;
  onOpenConnectModal?: () => void;
}

/**
 * Jedna karta na całą pracę modelu: podsumowanie zmian, podgląd różnic (opcjonalnie) i jedno zatwierdzenie.
 * Zatwierdzenie tworzy nową gałąź, zapisuje wszystkie pliki i — domyślnie — otwiera Pull Request.
 */
export function TaskReviewCard({ items: rawItems, messageId, onOpenConnectModal }: Props) {
  const repoCtx = useContext(RepoFileContext);
  const items = useMemo(() => dedupeWrites(rawItems), [rawItems]);
  const taskKey = useMemo(
    () => `task:${hash(buildGitHubActionKey(messageId, items.map((i) => i.rawJson).join("\n")))}`,
    [items, messageId]
  );

  const [token, setToken] = useState(() => getStoredGitHubToken());
  const [stored, setStored] = useState<StoredTask | null>(() => loadStore()[taskKey] ?? null);
  const [branch, setBranch] = useState(() => {
    const b = items[0]?.payload.branch?.trim();
    return b && b !== "main" && b !== "master" ? b : suggestBranchName();
  });
  const [openPr, setOpenPr] = useState(true);
  const [prTitle, setPrTitle] = useState(() => buildPrText(items).title);
  const [previews, setPreviews] = useState<Record<string, CommitPreview>>({});
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<StoredTask | null>(null);
  const seq = useRef(0);

  useEffect(() => subscribeGitHubTokenChange(() => setToken(getStoredGitHubToken())), []);

  // Zapisy wykonane automatycznie (stałe pozwolenie) — karta pokazuje je jako gotowe.
  const autoStates = items.map((it) => repoCtx?.githubActionStates[buildGitHubActionKey(messageId, it.rawJson)]);
  const autoDone = items.length > 0 && autoStates.every((s) => s?.status === "done");
  const autoRunning = autoStates.some((s) => s?.status === "running");
  const settled = stored ?? outcome;

  // Podgląd (liczniki zmian i różnice) — tylko dla niezakończonych zadań.
  useEffect(() => {
    if (!token || settled || autoDone || autoRunning) return;
    const run = ++seq.current;
    const timer = window.setTimeout(async () => {
      setChecking(true);
      setError(null);
      try {
        const entries = await Promise.all(
          items.map(async (it) => [it.id, await previewCommit(token, it.payload, branch.trim() || undefined)] as const)
        );
        if (run !== seq.current) return;
        setPreviews(Object.fromEntries(entries));
      } catch (err) {
        if (run === seq.current) setError(err instanceof Error ? err.message : "Nie udało się sprawdzić zmian.");
      } finally {
        if (run === seq.current) setChecking(false);
      }
    }, 450);
    return () => window.clearTimeout(timer);
  }, [token, items, branch, settled, autoDone, autoRunning]);

  const stats = useMemo(() => {
    let added = 0;
    let removed = 0;
    const perFile: Record<string, { added: number; removed: number; isNew: boolean }> = {};
    for (const it of items) {
      const p = previews[it.id];
      const c = p ? countChanges(p.before, p.after) : countChanges("", it.payload.content ?? "");
      perFile[it.id] = { ...c, isNew: p ? p.sha === null : false };
      added += c.added;
      removed += c.removed;
    }
    return { added, removed, perFile };
  }, [items, previews]);

  const repos = [...new Set(items.map((i) => i.payload.repo))];
  const anyPreview = Object.values(previews)[0];
  const direct = anyPreview ? anyPreview.branch === anyPreview.defaultBranch : false;
  const clipped = items.some((it) => (it.payload.content ?? "").includes("[...plik ucięty"));

  const finish = (task: StoredTask) => {
    saveTask(taskKey, task);
    setOutcome(task);
  };

  const approve = async () => {
    const active = getStoredGitHubToken();
    if (!active) {
      onOpenConnectModal?.();
      setError("Połącz konto GitHub, aby zatwierdzić pracę.");
      return;
    }
    if (clipped) return;
    setBusy(true);
    setError(null);
    const created = new Set<string>();
    let commits = 0;
    let prUrl: string | undefined;
    let prNumber: number | undefined;
    try {
      const fresh = await Promise.all(items.map(async (it) => [it, await previewCommit(active, it.payload, branch.trim() || undefined)] as const));
      for (const [it, prev] of fresh) {
        const key = `${prev.owner}/${prev.repo}:${prev.branch}`;
        await applyCommit(active, { ...prev, branchExists: prev.branchExists || created.has(key) }, it.payload.message);
        created.add(key);
        commits++;
      }
      repoCtx?.refreshRepoTree();
      const first = fresh[0]?.[1];
      if (openPr && first && first.branch !== first.defaultBranch) {
        const text = buildPrText(items);
        try {
          const pr = await createPullRequest(active, first.owner, first.repo, prTitle.trim() || text.title, text.body, first.branch, first.defaultBranch);
          prUrl = pr.htmlUrl;
          prNumber = pr.number;
        } catch (err) {
          // Pliki są już zapisane — informujemy, że zabrakło tylko PR-a.
          setError(`Zmiany zapisano w gałęzi ${first.branch}, ale nie udało się otworzyć PR: ${err instanceof Error ? err.message : "błąd"}`);
        }
      }
      finish({ status: "done", branch: first?.branch ?? branch, prUrl, prNumber, commits, owner: first?.owner, repo: first?.repo, at: Date.now() });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Błąd podczas zapisywania zmian.";
      setError(commits > 0 ? `Zapisano ${commits} z ${items.length} plików, potem: ${msg}` : msg);
    } finally {
      setBusy(false);
    }
  };

  const fileCount = `${items.length} ${items.length === 1 ? "plik" : items.length < 5 ? "pliki" : "plików"}`;

  if (autoDone && !settled) {
    const branchName = (autoStates[0]?.preview?.branch) ?? "";
    return (
      <div className="k-task is-done">
        <div className="k-task-head"><Check size={16} /><strong>Zmiany zapisane</strong><span className="k-faint">{fileCount}{branchName ? ` · ${branchName}` : ""}</span></div>
      </div>
    );
  }

  if (settled) {
    if (settled.status === "discarded") {
      return <div className="k-task is-muted"><div className="k-task-head"><strong>Praca odrzucona</strong><span className="k-faint">{fileCount}</span></div></div>;
    }
    return (
      <div className="k-task is-done">
        <div className="k-task-head">
          <Check size={16} />
          <strong>Praca zatwierdzona</strong>
          <span className="k-faint">{fileCount}{settled.branch ? ` · ${settled.branch}` : ""}</span>
        </div>
        {settled.prUrl && (
          <a className="k-task-link" href={settled.prUrl} target="_blank" rel="noopener noreferrer">
            <GitPullRequest size={14} /> Pull Request #{settled.prNumber} <ExternalLink size={12} />
          </a>
        )}
        {settled.owner && settled.repo && settled.branch && <CiChecks owner={settled.owner} repo={settled.repo} branch={settled.branch} />}
        {error && <div className="k-task-error"><AlertCircle size={14} />{error}</div>}
      </div>
    );
  }

  return (
    <div className="k-task">
      <div className="k-task-head">
        <Github size={16} />
        <strong>Praca gotowa do przeglądu</strong>
        <span className="k-faint">
          {fileCount} · <span className="k-add">+{stats.added}</span> <span className="k-del">−{stats.removed}</span>
          {repos.length === 1 ? ` · ${repos[0]}` : ""}
        </span>
      </div>

      <ul className="k-task-files">
        {items.map((it) => {
          const f = stats.perFile[it.id];
          const p = previews[it.id];
          const open = expanded === it.id;
          return (
            <li key={it.id}>
              <button type="button" className="k-task-file" onClick={() => setExpanded(open ? null : it.id)} aria-expanded={open}>
                <span className="k-ellipsis">{it.payload.path}</span>
                {f?.isNew && <span className="k-task-new">nowy</span>}
                <span className="k-add">+{f?.added ?? 0}</span>
                <span className="k-del">−{f?.removed ?? 0}</span>
                <ChevronDown size={14} className={open ? "k-rot" : ""} />
              </button>
              {open && (
                <pre className="k-task-diff">
                  {collapseDiff(diffLines(p?.before ?? "", p?.after ?? it.payload.content ?? "")).map((l, i) => (
                    <div key={i} className={`k-line is-${l.type}`}>{l.type === "add" ? "+ " : l.type === "del" ? "− " : "  "}{l.text}</div>
                  ))}
                </pre>
              )}
            </li>
          );
        })}
      </ul>

      {clipped && <div className="k-task-error"><AlertCircle size={14} />Treść któregoś pliku jest ucięta — zapis zablokowany. Poproś model o pełną wersję.</div>}
      {direct && <div className="k-task-warn"><AlertCircle size={14} />Zapis trafi bezpośrednio do gałęzi domyślnej.</div>}
      {error && <div className="k-task-error"><AlertCircle size={14} />{error}</div>}

      {showDetails && (
        <div className="k-task-details">
          <label>Gałąź<input value={branch} onChange={(e) => setBranch(e.target.value)} spellCheck={false} /></label>
          <label className="k-task-check"><input type="checkbox" checked={openPr} onChange={(e) => setOpenPr(e.target.checked)} />Otwórz Pull Request</label>
          {openPr && <label>Tytuł PR<input value={prTitle} onChange={(e) => setPrTitle(e.target.value)} /></label>}
        </div>
      )}

      <div className="k-task-actions">
        {token ? (
          <button type="button" className="k-btn is-primary" disabled={busy || checking && !anyPreview || clipped} onClick={() => void approve()}>
            {busy ? <Loader2 size={14} className="k-spin" /> : <Check size={14} />}
            {busy ? "Zapisuję…" : openPr ? "Zatwierdź i otwórz PR" : "Zatwierdź"}
          </button>
        ) : (
          <button type="button" className="k-btn is-primary" onClick={() => onOpenConnectModal?.()}><Github size={14} />Połącz z GitHub</button>
        )}
        <button type="button" className="k-btn" disabled={busy} onClick={() => finish({ status: "discarded", at: Date.now() })}>Odrzuć</button>
        <button type="button" className="k-link" onClick={() => setShowDetails((v) => !v)}>{showDetails ? "Ukryj ustawienia" : "Ustawienia"}</button>
      </div>
    </div>
  );
}
