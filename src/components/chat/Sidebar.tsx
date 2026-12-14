import {
Check,Folder,
FolderPlus,PanelLeft,
Pencil,
Plus,Search,Trash2,
UserCog,
X,
Github
} from "lucide-react";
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
  const { setSidebarOpen, threadSearch, setThreadSearch, selectedGroupFilter, setSelectedGroupFilter, creatingGroup, setCreatingGroup, newGroupName, setNewGroupName, renamingState, setRenamingState, renameDraft, setRenameDraft, setGithubModalOpen, groups, threads, activeThreadId, user, profileName, profilePhotoUrl, filteredThreads, unsearchedThreads, searchingCloud, loadThreadsForSearch, configuredProvidersCount, canCloudSync, openAccountSettings, handleSelectThread, handleNewChat, handleDeleteThread, startRenameThread, commitRenameThread, handleCreateGroup, handleDeleteGroup } = app;
  return (
    <aside className="sidebar">
        <div className="sidebar-top">
          <div className="brand">
            <StudioMark size={18} />
            <span>Kaskada AI</span>
          </div>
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

        <button type="button" className="new-chat-btn" onClick={handleNewChat}>
          <Plus size={15} />
          <span>Nowy czat</span>
        </button>

        <div className="sidebar-search">
          <Search size={13} />
          <input
            type="text"
            value={threadSearch}
            onChange={(e) => setThreadSearch(e.target.value)}
            placeholder="Szukaj rozmów..."
            aria-label="Szukaj rozmów"
          />
        </div>
        {canCloudSync && threadSearch.trim() && unsearchedThreads.length > 0 && (
          <button
            type="button"
            className="text-link-btn"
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
              onChange={(e) => setSelectedGroupFilter(e.target.value)}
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
              selectedGroupFilter !== "__ungrouped__" && (
                <button
                  type="button"
                  className="icon-btn-xs is-danger"
                  onClick={() => handleDeleteGroup(selectedGroupFilter)}
                  title="Usuń wybraną grupę"
                  aria-label="Usuń wybraną grupę"
                >
                  <Trash2 size={12} />
                </button>
              )}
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
            filteredThreads.map((thread) => {
              const isRenamingHere =
                renamingState?.threadId === thread.id &&
                renamingState.source === "sidebar";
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
                    <div className="thread-item-actions">
                      <button
                        type="button"
                        className="thread-action-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          startRenameThread(thread, "sidebar");
                        }}
                        title="Zmień nazwę"
                        aria-label="Zmień nazwę rozmowy"
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        type="button"
                        className="thread-delete"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteThread(thread.id);
                        }}
                        title="Usuń rozmowę"
                        aria-label="Usuń rozmowę"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="sidebar-footer flex flex-col gap-2">
          <button
            type="button"
            className="w-full py-2 px-3 rounded-xl bg-white/5 hover:bg-white/10 text-[var(--text-muted)] hover:text-[var(--text)] text-xs font-medium flex items-center gap-2.5 transition border border-[var(--border)]"
            onClick={() => setGithubModalOpen(true)}
          >
            <div className="w-6 h-6 rounded-lg bg-white/5 text-[var(--text)] flex items-center justify-center shrink-0 border border-white/5">
              <Github size={14} />
            </div>
            <div className="text-left flex-1 truncate">
              <div className="font-medium text-[var(--text)] truncate">GitHub Repozytoria</div>
              <div className="text-[10px] text-[var(--text-muted)] truncate">Przeglądaj, edytuj i twórz repo</div>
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
