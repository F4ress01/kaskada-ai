import { useEffect, useRef, useState } from "react";
import { Download, KeyRound, Menu } from "lucide-react";
import { ArtifactsPanel } from "../components/ArtifactsPanel";
import type { AppController } from "../hooks/useAppController";
import { Composer } from "./Composer";
import { Conversation } from "./Conversation";
import { Rail } from "./Rail";
import { useDismiss } from "./useDismiss";

const STARTERS = [
  "Wytłumacz mi różnicę między async/await a Promise",
  "Napisz konwerter jednostek w HTML z podglądem",
  "Porównaj React, Vue i Svelte w tabeli",
];

function Header({ app }: { app: AppController }) {
  const {
    setSidebarOpen, activeThread, messages, renamingState, setRenamingState, renameDraft, setRenameDraft,
    startRenameThread, commitRenameThread, handleExportMarkdown,
  } = app;
  const [menuOpen, setMenuOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useDismiss(ref, menuOpen, () => setMenuOpen(false));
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
      <div className="k-spacer" />
      {activeThread && messages.length > 0 && (
        <div ref={ref} className="k-row-menu">
          <button type="button" className="k-icon" aria-label="Eksportuj rozmowę" title="Eksportuj do Markdown" onClick={() => { setMenuOpen(false); void handleExportMarkdown(); }}>
            <Download size={17} />
          </button>
        </div>
      )}
    </header>
  );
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
      <ArtifactsPanel artifact={activeArtifact} theme={theme} onResizingChange={setResizing} onClose={() => setActiveArtifact(null)} />
    </div>
  );
}
