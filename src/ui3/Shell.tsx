import { createSharedDoc, deleteSharedDoc } from "../services/firebaseSync";
import { buildSharePayload, forgetShare, loadShares, newShareId, rememberShare, shareUrl } from "../utils/share";
import { getParent } from "../utils/branches";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Download, GitBranch, KeyRound, Menu } from "lucide-react";
const ArtifactsPanel = lazy(() => import("../components/ArtifactsPanel").then((m) => ({ default: m.ArtifactsPanel })));
import type { AppController } from "../hooks/useAppController";
import { Composer } from "./Composer";
import { Conversation } from "./Conversation";
import { Rail } from "./Rail";
import { MemorySheet, UsageSheet } from "./Sheets";
import type { SheetName } from "./bus";
import type { ChatMessage } from "../types";
import { buildShareHtml } from "../utils/exportHtml";
import { getProject } from "../utils/projects";
import { useMenuFlip } from "./useMenuFlip";
import { useDismiss } from "./useDismiss";

const STARTERS = [
  "Wytłumacz mi różnicę między async/await a Promise",
  "Napisz konwerter jednostek w HTML z podglądem",
  "Porównaj React, Vue i Svelte w tabeli",
];

function Header({ app }: { app: AppController }) {
  const {
    setSidebarOpen, activeThread, messages, renamingState, setRenamingState, renameDraft, setRenameDraft,
    startRenameThread, commitRenameThread, handleExportMarkdown, threads, handleSelectThread, user, showToast,
  } = app;
  const parentId = activeThread ? getParent(activeThread.id) : undefined;
  const parentThread = parentId ? threads.find((t) => t.id === parentId) : undefined;
  const [menuOpen, setMenuOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useDismiss(ref, menuOpen, () => setMenuOpen(false));
  const shareId = activeThread ? loadShares()[activeThread.id] : undefined;
  const [, setShareTick] = useState(0);
  const copyLink = async (id: string) => {
    const url = shareUrl(id, window.location.origin, window.location.pathname);
    try {
      await navigator.clipboard.writeText(url);
      showToast("Skopiowano link do rozmowy", "success");
    } catch {
      window.prompt("Skopiuj link:", url);
    }
  };
  const shareLink = async () => {
    if (!activeThread) return;
    if (shareId) { await copyLink(shareId); return; }
    if (!user || !user.emailVerified) { showToast("Aby udostępniać linki, zaloguj się na zweryfikowane konto.", "warn"); return; }
    const built = buildSharePayload(activeThread.title, messages);
    if ("error" in built) { showToast(built.error, "warn"); return; }
    if (!window.confirm(`Każdy, kto ma link, zobaczy treść tej rozmowy (${built.count} wiadomości, bez załączników). Możesz w każdej chwili zatrzymać udostępnianie. Kontynuować?`)) return;
    try {
      const id = newShareId();
      await createSharedDoc(user.uid, id, activeThread.title, built.json);
      rememberShare(activeThread.id, id);
      setShareTick((n) => n + 1);
      await copyLink(id);
    } catch {
      showToast("Nie udało się udostępnić rozmowy (sprawdź połączenie i reguły Firestore).", "warn");
    }
  };
  const stopSharing = async () => {
    if (!activeThread || !shareId) return;
    try {
      await deleteSharedDoc(shareId);
      forgetShare(activeThread.id);
      setShareTick((n) => n + 1);
      showToast("Link przestał działać", "success");
    } catch {
      showToast("Nie udało się zatrzymać udostępniania.", "warn");
    }
  };
  const renaming = activeThread && renamingState?.threadId === activeThread.id && renamingState.source === "topbar";

  return (
    <header className="k-header">
      {!app.sidebarOpen && (
        <button type="button" className="k-icon" aria-label="Otwórz panel" onClick={() => setSidebarOpen(true)}>
          <Menu size={19} />
        </button>
      )}
      {activeThread ? (
        renaming ? (
          <input
            autoFocus
            className="k-rename k-title-input"
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={() => commitRenameThread(activeThread.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitRenameThread(activeThread.id);
              if (e.key === "Escape") setRenamingState(null);
            }}
          />
        ) : (
          <button type="button" className="k-title" title="Zmień nazwę" onClick={() => startRenameThread(activeThread, "topbar")}>
            {activeThread.title}
          </button>
        )
      ) : (
        <span className="k-title is-plain">Nowa rozmowa</span>
      )}
      {parentThread && (
        <button type="button" className="k-branch-link" title={`Wróć do rozmowy źródłowej: ${parentThread.title}`} onClick={() => void handleSelectThread(parentThread.id)}>
          <GitBranch size={13} /> <span>{parentThread.title}</span>
        </button>
      )}
      <div className="k-spacer" />
      {activeThread && messages.length > 0 && (
        <div ref={ref} className="k-row-menu">
          <button type="button" className="k-icon" aria-label="Eksportuj rozmowę" aria-expanded={menuOpen} title="Eksportuj rozmowę" onClick={() => setMenuOpen((v) => !v)}>
            <Download size={17} />
          </button>
          {menuOpen && (
            <div className="k-menu" role="menu">
              <button type="button" className="k-menu-item" onClick={() => { setMenuOpen(false); void handleExportMarkdown(); }}>Markdown (.md)</button>
              <button type="button" className="k-menu-item" onClick={() => { setMenuOpen(false); exportJson(activeThread, messages); }}>JSON (.json)</button>
              <button type="button" className="k-menu-item" onClick={() => { setMenuOpen(false); exportHtml(activeThread, messages); }}>Strona HTML do udostępnienia</button>
              <div className="k-menu-sep" />
              <button type="button" className="k-menu-item" onClick={() => { setMenuOpen(false); void shareLink(); }}>
                {shareId ? "Skopiuj link do rozmowy" : "Udostępnij linkiem (tylko do odczytu)"}
              </button>
              {shareId && <button type="button" className="k-menu-item is-danger" onClick={() => { setMenuOpen(false); void stopSharing(); }}>Zatrzymaj udostępnianie</button>}
            </div>
          )}
        </div>
      )}
    </header>
  );
}

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportHtml(thread: { title: string }, messages: ChatMessage[]) {
  const safe = thread.title.replace(/[^\p{L}\p{N} ._-]+/gu, "").trim().slice(0, 60) || "rozmowa";
  download(`${safe}.html`, buildShareHtml(thread.title, messages), "text/html");
}

function exportJson(thread: { id: string; title: string }, messages: unknown[]) {
  const blob = new Blob([JSON.stringify({ id: thread.id, title: thread.title, exportedAt: new Date().toISOString(), messages }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const safe = thread.title.replace(/[^\p{L}\p{N} ._-]+/gu, "").trim().slice(0, 60) || "rozmowa";
  a.href = url;
  a.download = `${safe}.json`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Welcome({ app }: { app: AppController }) {
  const { currentModel, configuredProvidersCount, openAccountSettings, setPrompt, textareaRef } = app;
  const needsKey = configuredProvidersCount === 0 || !currentModel;
  return (
    <div className="k-welcome">
      <h1>W czym mogę pomóc?</h1>
      {needsKey ? (
        <div className="k-start">
          <p>Dodaj klucz API któregokolwiek dostawcy (OpenAI, Anthropic, Google i inni) albo włącz lokalną Ollamę.</p>
          <button type="button" className="k-btn is-primary" onClick={() => openAccountSettings("keys")}>
            <KeyRound size={15} /> Dodaj klucz API
          </button>
        </div>
      ) : (
        <p className="k-sub">Pytaj o cokolwiek. Rozmowa trafia do wybranego modelu.</p>
      )}
      <Composer app={app} />
      {!needsKey && (
        <div className="k-starters">
          {STARTERS.map((s) => (
            <button
              key={s}
              type="button"
              className="k-starter"
              onClick={() => {
                setPrompt(s);
                window.setTimeout(() => textareaRef.current?.focus(), 20);
              }}
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Shell({ app }: { app: AppController }) {
  useMenuFlip();
  const [sheet, setSheet] = useState<SheetName | null>(null);
  useEffect(() => {
    const onSheet = (e: Event) => setSheet((e as CustomEvent<SheetName>).detail);
    window.addEventListener("kaskada:sheet", onSheet);
    return () => window.removeEventListener("kaskada:sheet", onSheet);
  }, []);
  const { activeThread: shellThread, selectedGithubRepo, setSelectedGithubRepo } = app;
  // Rozmowa z projektu o przypisanym repozytorium ustawia je jako aktywne.
  useEffect(() => {
    const repo = shellThread?.groupId ? getProject(shellThread.groupId).repo : "";
    if (repo && repo !== selectedGithubRepo) setSelectedGithubRepo(repo);
  }, [shellThread?.id, shellThread?.groupId]); // eslint-disable-line react-hooks/exhaustive-deps
  const { sidebarOpen, setSidebarOpen, activeArtifact, setActiveArtifact, theme, messages, activeThread, loadingThreadMessagesId, activeThreadId } = app;
  const [resizing, setResizing] = useState(false);
  const loading = activeThread !== null && loadingThreadMessagesId !== null && loadingThreadMessagesId === activeThreadId && messages.length === 0;
  const empty = messages.length === 0 && !loading;

  return (
    <div className={["k-shell", sidebarOpen ? "rail-open" : "rail-closed", activeArtifact ? "has-artifact" : "", resizing ? "is-resizing" : ""].filter(Boolean).join(" ")}>
      {sidebarOpen && <div className="k-backdrop" onClick={() => setSidebarOpen(false)} aria-hidden="true" />}
      <Rail app={app} />
      <main className="k-main">
        <Header app={app} />
        {loading ? (
          <div className="k-loading" role="status">Wczytuję rozmowę…</div>
        ) : empty ? (
          <Welcome app={app} />
        ) : (
          <>
            <Conversation app={app} />
            <div className="k-dock">
              <Composer app={app} />
            </div>
          </>
        )}
      </main>
      {activeArtifact && (
        <Suspense fallback={<div className="k-loading">Ładowanie…</div>}>
          <ArtifactsPanel onSendToModel={(text) => void app.sendText(text)} artifact={activeArtifact} theme={theme} onResizingChange={setResizing} onClose={() => setActiveArtifact(null)} />
        </Suspense>
      )}
      {sheet === "memory" && <MemorySheet onClose={() => setSheet(null)} />}
      {sheet === "usage" && <UsageSheet usage={app.usage} onClose={() => setSheet(null)} />}
    </div>
  );
}
