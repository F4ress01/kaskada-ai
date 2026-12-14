import { useEffect, useState } from "react";
import {
  Check,
  Folder,
  FolderPlus,
  Github,
  Home,
  PanelLeft,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserCog,
  X,
} from "lucide-react";
import { groupThreadsByDate } from "../../utils/chat";
import type { AppController } from "../../hooks/useAppController";

function StudioMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="2.5" y="2.5" width="8" height="8" rx="2.2" fill="var(--accent)" />
      <rect
        x="13.5"
        y="2.5"
        width="8"
        height="8"
        rx="2.2"
        fill="var(--accent)"
        fillOpacity="0.45"
      />
      <rect
        x="2.5"
        y="13.5"
        width="8"
        height="8"
        rx="2.2"
        fill="var(--accent)"
        fillOpacity="0.45"
      />
      <rect x="13.5" y="13.5" width="8" height="8" rx="2.2" fill="var(--accent)" />
    </svg>
  );
}

export function Sidebar({ app }: { app: AppController }) {
  const {
    setSidebarOpen,
    setViewMode,
    threadSearch,
    setThreadSearch,
    selectedGroupFilter,
    setSelectedGroupFilter,
    creatingGroup,
    setCreatingGroup,
    newGroupName,
    setNewGroupName,
    renamingState,
    setRenamingState,
    renameDraft,
    setRenameDraft,
    setGithubModalOpen,
    groups,
    threads,
    activeThreadId,
    user,
    profileName,
    profilePhotoUrl,
    filteredThreads,
    unsearchedThreads,
    searchingCloud,
    loadThreadsForSearch,
    configuredProvidersCount,
    canCloudSync,
    openAccountSettings,
    handleSelectThread,
    handleNewChat,
    handleDeleteThread,
    startRenameThread,
    commitRenameThread,
    handleCreateGroup,
    handleDeleteGroup,
    searchInputRef,
  } = app;

  const [confirmDeleteThreadId, setConfirmDeleteThreadId] = useState<string | null>(null);
  const [confirmDeleteGroupId, setConfirmDeleteGroupId] = useState<string | null>(null);

  useEffect(() => {
    if (!confirmDeleteThreadId) return;
    const timer = window.setTimeout(() => setConfirmDeleteThreadId(null), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteThreadId]);

  useEffect(() => {
    if (!confirmDeleteGroupId) return;
    const timer = window.setTimeout(() => setConfirmDeleteGroupId(null), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteGroupId]);

  const timeGroups = groupThreadsByDate(filteredThreads);

  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <button
          type="button"
          className="brand brand-btn"
          onClick={() => setViewMode("home")}
          title="Przejdź na stronę główną"
        >
          <StudioMark size={18} />
          <span>Kaskada AI</span>
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setSidebarOpen(false)}
          title="Zwiń panel"
          aria-label="Zwiń panel"
        >
          <PanelLeft size={16} />
        </button>
      </div>

      <div className="sidebar-nav-actions">
        <button type="button" className="new-chat-btn" onClick={handleNewChat}>
          <Plus size={15} />
          <span>Nowy czat</span>
        </button>
        <button
          type="button"
          className="sidebar-home-btn"
          onClick={() => setViewMode("home")}
          title="Otwórz stronę główną"
          aria-label="Strona główna"
        >
          <Home size={15} />
        </button>
      </div>

      <div className="sidebar-search">
        <Search size={13} />
        <input
          ref={searchInputRef}
          type="text"
          value={threadSearch}
          onChange={(e) => setThreadSearch(e.target.value)}
          placeholder="Szukaj rozmów..."
          aria-label="Szukaj rozmów"
        />
        {threadSearch.length > 0 && (
          <button
            type="button"
            className="sidebar-search-clear"
            onClick={() => {
              setThreadSearch("");
              searchInputRef.current?.focus();
            }}
            aria-label="Wyczyść wyszukiwanie"
            title="Wyczyść (Ctrl+K)"
          >
            <X size={12} />
          </button>
        )}
      </div>
      {canCloudSync && threadSearch.trim() && unsearchedThreads.length > 0 && (
        <button
          type="button"
          className="text-link-btn sidebar-cloud-search-btn"
          disabled={searchingCloud}
          onClick={() => void loadThreadsForSearch()}
        >
          {searchingCloud
            ? `Pobieram rozmowy… (zostało ${unsearchedThreads.length})`
            : `Przeszukaj też treść z chmury (${unsearchedThreads.length})`}
        </button>
      )}

      {/* Grupy / foldery */}
      <div className="groups-bar">
        <div className="groups-bar-row">
          <Folder size={13} className="groups-icon" />
          <select
            className="group-filter-select"
            value={selectedGroupFilter}
            onChange={(e) => {
              setSelectedGroupFilter(e.target.value);
              setConfirmDeleteGroupId(null);
            }}
            aria-label="Filtruj rozmowy po grupie"
          >
            <option value="__all__">Wszystkie rozmowy</option>
            <option value="__ungrouped__">Bez grupy</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="icon-btn-xs"
            onClick={() => setCreatingGroup((v) => !v)}
            title="Utwórz grupę"
            aria-label="Utwórz grupę"
          >
            <FolderPlus size={13} />
          </button>
          {selectedGroupFilter !== "__all__" &&
            selectedGroupFilter !== "__ungrouped__" &&
            (confirmDeleteGroupId === selectedGroupFilter ? (
              <div className="delete-confirm-inline">
                <button
                  type="button"
                  className="icon-btn-xs is-danger-confirm"
                  onClick={() => {
                    handleDeleteGroup(selectedGroupFilter);
                    setConfirmDeleteGroupId(null);
                  }}
                  title="Potwierdź usunięcie grupy"
                  aria-label="Potwierdź usunięcie grupy"
                >
                  <Check size={12} />
                </button>
                <button
                  type="button"
                  className="icon-btn-xs"
                  onClick={() => setConfirmDeleteGroupId(null)}
                  title="Anuluj"
                  aria-label="Anuluj usunięcie grupy"
                >
                  <X size={12} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="icon-btn-xs is-danger"
                onClick={() => setConfirmDeleteGroupId(selectedGroupFilter)}
                title="Usuń wybraną grupę"
                aria-label="Usuń wybraną grupę"
              >
                <Trash2 size={12} />
              </button>
            ))}
        </div>

        {creatingGroup && (
          <div className="group-create-row">
            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleCreateGroup();
                } else if (e.key === "Escape") {
                  setCreatingGroup(false);
                  setNewGroupName("");
                }
              }}
              placeholder="Nazwa grupy..."
              autoFocus
              aria-label="Nazwa nowej grupy"
            />
            <button
              type="button"
              className="icon-btn-xs"
              onClick={handleCreateGroup}
              aria-label="Zapisz grupę"
            >
              <Check size={13} />
            </button>
          </div>
        )}
      </div>

      <div className="threads-scroll">
        {filteredThreads.length === 0 ? (
          <div className="threads-empty">
            {threads.length === 0 ? "Brak historii rozmów." : "Brak wyników w tej grupie."}
          </div>
        ) : (
          timeGroups.map((bucket) => (
            <div key={bucket.label} className="sidebar-date-group">
              <div className="sidebar-date-label">{bucket.label}</div>
              {bucket.threads.map((thread) => {
                const isRenamingHere =
                  renamingState?.threadId === thread.id &&
                  renamingState.source === "sidebar";
                const isConfirmingDelete = confirmDeleteThreadId === thread.id;
                const groupObj = thread.groupId
                  ? groups.find((g) => g.id === thread.groupId)
                  : undefined;

                return (
                  <div
                    key={thread.id}
                    className={`thread-item ${thread.id === activeThreadId ? "is-active" : ""}`}
                    onClick={() => {
                      if (!isRenamingHere) {
                        void handleSelectThread(thread.id);
                      }
                    }}
                  >
                    {isRenamingHere ? (
                      <div
                        className="rename-inline-wrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="text"
                          className="thread-rename-input"
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => commitRenameThread(thread.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              commitRenameThread(thread.id);
                            } else if (e.key === "Escape") {
                              setRenamingState(null);
                            }
                          }}
                          autoFocus
                          aria-label="Nowa nazwa rozmowy"
                        />
                        <button
                          type="button"
                          className="icon-btn-xs"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => commitRenameThread(thread.id)}
                          aria-label="Zapisz nazwę"
                          title="Zapisz"
                        >
                          <Check size={13} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn-xs"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => setRenamingState(null)}
                          aria-label="Anuluj zmianę nazwy"
                          title="Anuluj"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    ) : (
                      <div className="thread-item-main">
                        <span
                          className="thread-title"
                          title={thread.title}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            startRenameThread(thread, "sidebar");
                          }}
                        >
                          {thread.title}
                        </span>
                        {groupObj && <span className="thread-group-tag">{groupObj.name}</span>}
                      </div>
                    )}

                    {!isRenamingHere && (
                      <div
                        className={`thread-item-actions ${isConfirmingDelete ? "is-confirming" : ""}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isConfirmingDelete ? (
                          <>
                            <button
                              type="button"
                              className="thread-confirm-btn"
                              onClick={() => {
                                handleDeleteThread(thread.id);
                                setConfirmDeleteThreadId(null);
                              }}
                              title="Potwierdź usunięcie"
                              aria-label="Potwierdź usunięcie rozmowy"
                            >
                              Usuń
                            </button>
                            <button
                              type="button"
                              className="thread-cancel-btn"
                              onClick={() => setConfirmDeleteThreadId(null)}
                              title="Anuluj"
                              aria-label="Anuluj usuwanie"
                            >
                              <X size={12} />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="thread-action-btn"
                              onClick={() => startRenameThread(thread, "sidebar")}
                              title="Zmień nazwę"
                              aria-label="Zmień nazwę rozmowy"
                            >
                              <Pencil size={12} />
                            </button>
                            <button
                              type="button"
                              className="thread-delete"
                              onClick={() => setConfirmDeleteThreadId(thread.id)}
                              title="Usuń rozmowę"
                              aria-label="Usuń rozmowę"
                            >
                              <Trash2 size={12} />
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>

      <div className="sidebar-footer flex flex-col gap-2">
        <button
          type="button"
          className="sidebar-github-btn"
          onClick={() => setGithubModalOpen(true)}
        >
          <div className="sidebar-github-icon">
            <Github size={14} />
          </div>
          <div className="text-left flex-1 truncate">
            <div className="font-medium text-[var(--text)] truncate">GitHub Repozytoria</div>
            <div className="text-[10px] text-[var(--text-muted)] truncate">
              Przeglądaj, edytuj i twórz repo
            </div>
          </div>
        </button>

        <button
          type="button"
          className="sidebar-account-btn"
          onClick={() => openAccountSettings("account")}
        >
          <div className="sidebar-account-avatar">
            {profilePhotoUrl ? (
              <img
                src={profilePhotoUrl}
                alt={profileName}
                className="sidebar-account-avatar-img"
              />
            ) : user || profileName !== "Użytkownik" ? (
              (profileName || user?.displayName || user?.email || "K")
                .slice(0, 2)
                .toUpperCase()
            ) : (
              <UserCog size={14} />
            )}
          </div>
          <div className="sidebar-account-text">
            <span className="sidebar-account-title">
              {user
                ? profileName || user.displayName || user.email || "Konto"
                : profileName !== "Użytkownik"
                  ? profileName
                  : "Ustawienia konta"}
            </span>
            <span className="sidebar-account-sub">
              {user
                ? `Motyw · Klucze API (${configuredProvidersCount}) · Konto`
                : `Zaloguj się · Motyw · Klucze (${configuredProvidersCount})`}
            </span>
          </div>
        </button>
      </div>
    </aside>
  );
}
