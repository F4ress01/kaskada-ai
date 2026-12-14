import { Check, Download, Home, KeyRound, PanelLeft, Pencil, X } from "lucide-react";
import { formatUsdPln } from "../../utils/cost";
import type { AppController } from "../../hooks/useAppController";

export function TopBar({ app }: { app: AppController }) {
  const {
    sidebarOpen,
    setSidebarOpen,
    setViewMode,
    renamingState,
    setRenamingState,
    renameDraft,
    setRenameDraft,
    groups,
    activeThread,
    messages,
    activeThreadCost,
    currentModel,
    configuredProvidersCount,
    openAccountSettings,
    startRenameThread,
    commitRenameThread,
    handleChangeThreadGroup,
    handleExportMarkdown,
  } = app;

  return (
    <header className="topbar">
      <div className="topbar-left">
        {!sidebarOpen && (
          <button
            type="button"
            className="icon-btn"
            onClick={() => setSidebarOpen(true)}
            title="Otwórz historię"
            aria-label="Otwórz historię"
          >
            <PanelLeft size={16} />
          </button>
        )}

        <button
          type="button"
          className="icon-btn"
          onClick={() => setViewMode("home")}
          title="Strona główna"
          aria-label="Strona główna"
        >
          <Home size={15} />
        </button>

        {activeThread &&
        renamingState?.threadId === activeThread.id &&
        renamingState.source === "topbar" ? (
          <div className="rename-inline-wrap topbar-rename-wrap">
            <input
              type="text"
              className="topbar-rename-input"
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onBlur={() => commitRenameThread(activeThread.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitRenameThread(activeThread.id);
                } else if (e.key === "Escape") {
                  setRenamingState(null);
                }
              }}
              autoFocus
              aria-label="Zmień tytuł rozmowy"
            />
            <button
              type="button"
              className="icon-btn-xs"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => commitRenameThread(activeThread.id)}
              aria-label="Zapisz tytuł"
              title="Zapisz"
            >
              <Check size={13} />
            </button>
            <button
              type="button"
              className="icon-btn-xs"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setRenamingState(null)}
              aria-label="Anuluj zmianę tytułu"
              title="Anuluj"
            >
              <X size={13} />
            </button>
          </div>
        ) : (
          <div className="topbar-title-wrap">
            <span
              className="topbar-title"
              onDoubleClick={() => {
                if (activeThread) startRenameThread(activeThread, "topbar");
              }}
            >
              {activeThread ? activeThread.title : "Nowa rozmowa"}
            </span>
            {activeThread && (
              <button
                type="button"
                className="icon-btn-xs"
                onClick={() => startRenameThread(activeThread, "topbar")}
                title="Zmień nazwę rozmowy"
                aria-label="Zmień nazwę rozmowy"
              >
                <Pencil size={12} />
              </button>
            )}
          </div>
        )}

        {activeThread && groups.length > 0 && (
          <select
            className="topbar-group-select"
            value={activeThread.groupId || ""}
            onChange={(e) => handleChangeThreadGroup(activeThread.id, e.target.value)}
            aria-label="Przypisz rozmowę do grupy"
          >
            <option value="">Bez grupy</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="topbar-right">
        {configuredProvidersCount === 0 ? (
          <button
            type="button"
            className="topbar-keys-btn is-callout"
            onClick={() => openAccountSettings("keys")}
          >
            <KeyRound size={14} />
            <span className="topbar-keys-full">Dodaj klucze API</span>
            <span className="topbar-keys-short">Klucze</span>
          </button>
        ) : (
          currentModel && (
            <span className="topbar-model-note" title={`Aktywny model: ${currentModel.name}`}>
              {currentModel.name}
            </span>
          )
        )}

        {activeThread && messages.length > 0 && (
          <>
            {activeThreadCost.knownResponses > 0 && (
              <span
                className="topbar-cost font-mono tabular-nums"
                title="Szacowany koszt rozmowy na podstawie raportowanych tokenów i znanych stawek (1 USD ≈ 4,00 zł)"
              >
                {formatUsdPln(activeThreadCost.totalUsd)}
              </span>
            )}
            <button
              type="button"
              className="topbar-action-btn"
              onClick={() => void handleExportMarkdown()}
              title="Eksportuj rozmowę do pliku Markdown (.md)"
              aria-label="Eksportuj rozmowę do pliku Markdown"
            >
              <Download size={14} />
              <span className="topbar-btn-label">Eksportuj .md</span>
            </button>
          </>
        )}
      </div>
    </header>
  );
}
