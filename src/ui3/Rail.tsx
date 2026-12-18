import { loadBranches, orderWithBranches } from "../utils/branches";
import { useEffect, useRef, useState } from "react";
import { Folder, GitBranch, Github, MoreHorizontal, Settings2, PanelLeftClose, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import type { AppController } from "../hooks/useAppController";
import { groupThreadsByDate, matchSnippet } from "../utils/chat";
import { Mark } from "./Bits";
import { ProjectSheet } from "./ProjectSheet";
import { useDismiss } from "./useDismiss";

export function Rail({ app }: { app: AppController }) {
  const {
    setSidebarOpen, threadSearch, setThreadSearch, searchInputRef, selectedGroupFilter, setSelectedGroupFilter,
    groups, threads, filteredThreads, activeThreadId, renamingState, setRenamingState, renameDraft, setRenameDraft,
    startRenameThread, commitRenameThread, handleSelectThread, handleNewChat, handleDeleteThread,
    handleChangeThreadGroup, newGroupName, setNewGroupName, handleCreateGroup, handleDeleteGroup,
    canCloudSync, searchingCloud, unsearchedThreads, loadThreadsForSearch, user, profileName, profilePhotoUrl,
    openAccountSettings, setGithubModalOpen,
  } = app;

  const branches = loadBranches();
  const closeIfNarrow = () => { if (typeof window !== "undefined" && window.innerWidth <= 760) setSidebarOpen(false); };
  const [menuId, setMenuId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [projectSheet, setProjectSheet] = useState(false);
  const [pendingGroup, setPendingGroup] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  useDismiss(menuRef, menuId !== null, () => setMenuId(null));

  useEffect(() => {
    if (!confirmId) return;
    const t = window.setTimeout(() => setConfirmId(null), 3500);
    return () => window.clearTimeout(t);
  }, [confirmId]);

  // Tworzenie grupy korzysta ze stanu kontrolera, więc czekamy aż nazwa się zapisze.
  useEffect(() => {
    if (pendingGroup !== null && newGroupName === pendingGroup) {
      handleCreateGroup();
      setPendingGroup(null);
    }
  }, [pendingGroup, newGroupName, handleCreateGroup]);

  const buckets = groupThreadsByDate(filteredThreads);
  const displayName = user ? profileName || user.displayName || user.email || "Konto" : "Konto";
  const hasGroups = groups.length > 0;

  const createGroup = () => {
    const name = window.prompt("Nazwa nowego projektu");
    if (name?.trim()) {
      setNewGroupName(name.trim());
      setPendingGroup(name.trim());
    }
  };

  return (
    <aside className="k-rail" aria-label="Rozmowy">
      <div className="k-rail-top">
        <span className="k-brand"><Mark /> Kaskada</span>
        <button type="button" className="k-icon" aria-label="Zwiń panel" onClick={() => setSidebarOpen(false)}>
          <PanelLeftClose size={17} />
        </button>
      </div>

      <button type="button" className="k-new" onClick={() => { handleNewChat(); }}>
        <Plus size={16} /> Nowa rozmowa
      </button>

      <div className="k-search">
        <Search size={14} />
        <input
          ref={searchInputRef}
          value={threadSearch}
          onChange={(e) => setThreadSearch(e.target.value)}
          placeholder="Szukaj (Ctrl K)"
          aria-label="Szukaj w rozmowach"
        />
        {threadSearch && (
          <button type="button" className="k-icon" aria-label="Wyczyść" onClick={() => setThreadSearch("")}>
            <X size={13} />
          </button>
        )}
      </div>

      {canCloudSync && threadSearch.trim() && unsearchedThreads.length > 0 && (
        <button type="button" className="k-link k-cloud" disabled={searchingCloud} onClick={() => void loadThreadsForSearch()}>
          {searchingCloud ? "Pobieram rozmowy…" : `Szukaj też w treści z chmury (${unsearchedThreads.length})`}
        </button>
      )}

      {hasGroups && (
        <div className="k-groups">
          <Folder size={13} />
          <select value={selectedGroupFilter} onChange={(e) => setSelectedGroupFilter(e.target.value)} aria-label="Projekt">
            <option value="__all__">Wszystkie rozmowy</option>
            <option value="__ungrouped__">Bez projektu</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </select>
          {selectedGroupFilter !== "__all__" && selectedGroupFilter !== "__ungrouped__" && (
            <button type="button" className="k-icon" aria-label="Ustawienia projektu" title="Instrukcja i repozytorium projektu" onClick={() => setProjectSheet(true)}>
              <Settings2 size={14} />
            </button>
          )}
        </div>
      )}

      {!hasGroups && (
        <button type="button" className="k-link k-cloud" onClick={createGroup}>+ Nowy projekt</button>
      )}

      {projectSheet && groups.find((g) => g.id === selectedGroupFilter) && (
        <ProjectSheet
          groupId={selectedGroupFilter}
          name={groups.find((g) => g.id === selectedGroupFilter)!.name}
          onClose={() => setProjectSheet(false)}
          onDelete={() => handleDeleteGroup(selectedGroupFilter)}
        />
      )}

      <nav className="k-threads">
        {filteredThreads.length === 0 ? (
          <p className="k-empty">{threads.length === 0 ? "Tu pojawią się Twoje rozmowy." : "Nic nie znaleziono."}</p>
        ) : (
          buckets.map((b) => (
            <div key={b.label}>
              <div className="k-group-label">{b.label}</div>
              {orderWithBranches(b.threads, branches).map(({ thread: t, depth }) => {
                const renaming = renamingState?.threadId === t.id && renamingState.source === "sidebar";
                return (
                  <div key={t.id} className={`k-thread-row ${t.id === activeThreadId ? "is-active" : ""} ${depth ? "is-branch" : ""}`} style={depth ? { marginLeft: depth * 12 } : undefined}>
                    {renaming ? (
                      <input
                        autoFocus
                        className="k-rename"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={() => commitRenameThread(t.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") commitRenameThread(t.id);
                          if (e.key === "Escape") setRenamingState(null);
                        }}
                      />
                    ) : (
                      <button type="button" className="k-thread-title" title={t.title} onClick={() => void handleSelectThread(t.id)}>
                        {branches[t.id] && <GitBranch size={12} className="k-branch-ico" aria-label="Gałąź" />}
                        {t.title}
                        {threadSearch.trim() && matchSnippet(t, threadSearch) && <span className="k-snippet">{matchSnippet(t, threadSearch)}</span>}
                      </button>
                    )}
                    {!renaming && (
                      <div className="k-row-menu" ref={menuId === t.id ? menuRef : undefined}>
                        <button type="button" className="k-icon k-more" aria-label="Opcje rozmowy" aria-expanded={menuId === t.id} onClick={() => setMenuId(menuId === t.id ? null : t.id)}>
                          <MoreHorizontal size={16} />
                        </button>
                        {menuId === t.id && (
                          <div className="k-menu" role="menu">
                            <button type="button" className="k-menu-item" onClick={() => { setMenuId(null); startRenameThread(t, "sidebar"); }}>
                              <Pencil size={14} /> Zmień nazwę
                            </button>
                            <div className="k-menu-label">Projekt</div>
                            <button type="button" className={`k-menu-item ${!t.groupId ? "is-on" : ""}`} onClick={() => { setMenuId(null); handleChangeThreadGroup(t.id, ""); }}>
                              Bez projektu
                            </button>
                            {groups.map((g) => (
                              <button key={g.id} type="button" className={`k-menu-item ${t.groupId === g.id ? "is-on" : ""}`} onClick={() => { setMenuId(null); handleChangeThreadGroup(t.id, g.id); }}>
                                {g.name}
                              </button>
                            ))}
                            <button type="button" className="k-menu-item" onClick={() => { setMenuId(null); createGroup(); }}>
                              <Plus size={14} /> Nowy projekt…
                            </button>
                            <div className="k-menu-sep" />
                            {confirmId === t.id ? (
                              <button type="button" className="k-menu-item is-danger" onClick={() => { handleDeleteThread(t.id); setConfirmId(null); setMenuId(null); }}>
                                <Trash2 size={14} /> Na pewno usunąć?
                              </button>
                            ) : (
                              <button type="button" className="k-menu-item is-danger" onClick={() => setConfirmId(t.id)}>
                                <Trash2 size={14} /> Usuń
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))
        )}
      </nav>

      <div className="k-rail-foot">
        <button type="button" className="k-account" onClick={() => { closeIfNarrow(); openAccountSettings(); }}>
          <span className="k-avatar-user">
            {profilePhotoUrl ? <img src={profilePhotoUrl} alt="" /> : displayName.slice(0, 1).toUpperCase()}
          </span>
          <span className="k-ellipsis">{user ? displayName : "Konto i klucze API"}</span>
        </button>
        <button type="button" className="k-icon" aria-label="Repozytoria GitHub" title="Repozytoria GitHub" onClick={() => { closeIfNarrow(); setGithubModalOpen(true); }}>
          <Github size={17} />
        </button>
      </div>
    </aside>
  );
}
