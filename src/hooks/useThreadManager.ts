import { useMemo, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { User } from "firebase/auth";
import {
  deleteCloudGroup,
  deleteCloudThread,
  loadCloudThreadMessages,
  sanitizeFirestoreId,
  saveCloudGroup,
  updateCloudThreadMeta,
} from "../services/firebaseSync";
import type { ArtifactItem, ChatMessage, ChatThread, ModelConfig, ThreadGroup } from "../types";
import { setParent } from "../utils/branches";
import { makeId, threadMatches } from "../utils/chat";
import { downloadThreadMarkdown } from "../utils/exportMarkdown";
import { withoutPendingDeletes } from "../utils/pendingDeletes";
import type { ToastItem } from "./useAppController";

interface UseThreadManagerOptions {
  threads: ChatThread[];
  setThreads: Dispatch<SetStateAction<ChatThread[]>>;
  threadsRef: MutableRefObject<ChatThread[]>;
  activeThreadId: string | null;
  setActiveThreadId: Dispatch<SetStateAction<string | null>>;
  activeThread: ChatThread | null;
  groups: ThreadGroup[];
  setGroups: Dispatch<SetStateAction<ThreadGroup[]>>;
  models: ModelConfig[];
  isBusy: boolean;
  user: User | null;
  canCloudSync: boolean;
  loadingThreadMessagesId: string | null;
  setLoadingThreadMessagesId: Dispatch<SetStateAction<string | null>>;
  setActiveArtifact: Dispatch<SetStateAction<ArtifactItem | null>>;
  setViewMode: Dispatch<SetStateAction<"home" | "chat">>;
  setSidebarOpen: Dispatch<SetStateAction<boolean>>;
  setModelMenuOpen: Dispatch<SetStateAction<boolean>>;
  retryMenuMsgId: string | null;
  setRetryMenuMsgId: Dispatch<SetStateAction<string | null>>;
  editingMsgId: string | null;
  setEditingMsgId: Dispatch<SetStateAction<string | null>>;
  setPrompt: Dispatch<SetStateAction<string>>;
  setAttachmentNotice: Dispatch<SetStateAction<string>>;
  textareaRef: MutableRefObject<HTMLTextAreaElement | null>;
  showToast: (message: string, tone?: ToastItem["tone"]) => void;
  syncThreadAfterTurn: (threadId: string, removedMessageIds?: string[]) => void;
}

export function useThreadManager({
  threads,
  setThreads,
  threadsRef,
  activeThreadId,
  setActiveThreadId,
  activeThread,
  groups,
  setGroups,
  models,
  isBusy,
  user,
  canCloudSync,
  loadingThreadMessagesId,
  setLoadingThreadMessagesId,
  setActiveArtifact,
  setViewMode,
  setSidebarOpen,
  setModelMenuOpen,
  retryMenuMsgId,
  setRetryMenuMsgId,
  editingMsgId,
  setEditingMsgId,
  setPrompt,
  setAttachmentNotice,
  textareaRef,
  showToast,
  syncThreadAfterTurn,
}: UseThreadManagerOptions) {
  const [threadSearch, setThreadSearch] = useState("");
  const [selectedGroupFilter, setSelectedGroupFilter] = useState<string>("__all__");
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [renamingState, setRenamingState] = useState<{
    threadId: string;
    source: "sidebar" | "topbar";
  } | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const filteredThreads = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    return threads.filter((t) => {
      if (selectedGroupFilter === "__ungrouped__" && t.groupId) return false;
      if (
        selectedGroupFilter !== "__all__" &&
        selectedGroupFilter !== "__ungrouped__" &&
        t.groupId !== selectedGroupFilter
      ) {
        return false;
      }
      if (q && !threadMatches(t, q)) return false;
      return true;
    });
  }, [threads, threadSearch, selectedGroupFilter]);

  const updateThreadMessages = (
    threadId: string,
    updater: (prev: ChatMessage[]) => ChatMessage[]
  ) => {
    setThreads((prev) =>
      prev.map((t) =>
        t.id === threadId
          ? {
              ...t,
              updatedAt: Date.now(),
              messagesLoaded: true,
              messages: updater(t.messages),
            }
          : t
      )
    );
  };

  const handleSelectThread = async (threadId: string) => {
    if (isBusy) return;
    setViewMode("chat");
    setActiveThreadId(threadId);
    setActiveArtifact(null);
    setRetryMenuMsgId(null);
    setEditingMsgId(null);
    setRenamingState(null);
    if (typeof window !== "undefined" && window.innerWidth <= 760) {
      setSidebarOpen(false);
    }

    const target = threads.find((t) => t.id === threadId);
    if (canCloudSync && user && target && !target.messagesLoaded) {
      setLoadingThreadMessagesId(threadId);
      try {
        const loadedMsgs = withoutPendingDeletes(
          threadId,
          await loadCloudThreadMessages(user.uid, threadId)
        );
        setThreads((prev) =>
          prev.map((t) =>
            t.id === threadId
              ? { ...t, messages: loadedMsgs, messagesLoaded: true }
              : t
          )
        );
      } catch {
        setAttachmentNotice("Nie udało się pobrać rozmowy z chmury. Kliknij ją ponownie.");
      } finally {
        setLoadingThreadMessagesId((prev) => (prev === threadId ? null : prev));
      }
    } else {
      setLoadingThreadMessagesId(null);
    }
  };

  const handleNewChat = () => {
    if (isBusy) return;
    setViewMode("chat");
    setActiveThreadId(null);
    setLoadingThreadMessagesId(null);
    setActiveArtifact(null);
    setModelMenuOpen(false);
    setRetryMenuMsgId(null);
    setEditingMsgId(null);
    setRenamingState(null);
    if (typeof window !== "undefined" && window.innerWidth <= 760) {
      setSidebarOpen(false);
    }
    setTimeout(() => textareaRef.current?.focus(), 20);
  };

  const enterChat = (options?: { newChat?: boolean; starterPrompt?: string }) => {
    setViewMode("chat");
    if (options?.newChat) {
      setActiveThreadId(null);
      setLoadingThreadMessagesId(null);
      setActiveArtifact(null);
    }
    if (options?.starterPrompt) {
      setPrompt(options.starterPrompt);
    }
    setTimeout(() => textareaRef.current?.focus(), 40);
  };

  const handleDeleteThread = (threadId: string) => {
    if (isBusy && threadId === activeThreadId) return;
    if (loadingThreadMessagesId === threadId) {
      setLoadingThreadMessagesId(null);
    }
    if (renamingState?.threadId === threadId) {
      setRenamingState(null);
    }
    setThreads((prev) => {
      const filtered = prev.filter((t) => t.id !== threadId);
      if (activeThreadId === threadId) {
        setActiveThreadId(filtered[0]?.id ?? null);
        setActiveArtifact(null);
      }
      return filtered;
    });
    if (canCloudSync && user) {
      void deleteCloudThread(user.uid, threadId);
    }
    showToast("Usunięto rozmowę", "info");
  };

  const handleDeleteMessage = (msgId: string) => {
    if (isBusy || !activeThread) return;
    const exists = activeThread.messages.some((m) => m.id === msgId);
    if (!exists) return;

    if (editingMsgId === msgId) setEditingMsgId(null);
    if (retryMenuMsgId === msgId) setRetryMenuMsgId(null);

    updateThreadMessages(activeThread.id, (prev) => prev.filter((m) => m.id !== msgId));
    syncThreadAfterTurn(activeThread.id, [msgId]);
  };

  /** Tworzy nową rozmowę z kopią wiadomości do wskazanej włącznie — można w niej pójść inną drogą, nic nie tracąc. */
  const handleBranchThread = (msgId: string) => {
    if (isBusy || !activeThread) return;
    const idx = activeThread.messages.findIndex((m) => m.id === msgId);
    if (idx < 0) return;
    const now = Date.now();
    const copied: ChatMessage[] = activeThread.messages.slice(0, idx + 1).map((m) => ({
      ...m,
      id: makeId(),
      streaming: false,
      streamingStartedAt: undefined,
    }));
    const base = activeThread.title.replace(/ · gałąź( \d+)?$/, "");
    const siblings = threads.filter((t) => t.title === `${base} · gałąź` || t.title.startsWith(`${base} · gałąź `)).length;
    const branch: ChatThread = {
      id: sanitizeFirestoreId(makeId()),
      title: siblings ? `${base} · gałąź ${siblings + 1}` : `${base} · gałąź`,
      groupId: activeThread.groupId,
      updatedAt: now,
      messages: copied,
      messagesLoaded: true,
    };
    setParent(branch.id, activeThread.id);
    setThreads((prev) => [branch, ...prev]);
    setActiveThreadId(branch.id);
    setActiveArtifact(null);
    syncThreadAfterTurn(branch.id);
    showToast("Utworzono gałąź rozmowy", "success");
  };

  const startRenameThread = (thread: ChatThread, source: "sidebar" | "topbar") => {
    setRenamingState({ threadId: thread.id, source });
    setRenameDraft(thread.title);
  };

  const commitRenameThread = (threadId: string) => {
    const trimmed = renameDraft.trim().slice(0, 200);
    setRenamingState(null);
    if (!trimmed) return;
    const target = threadsRef.current.find((t) => t.id === threadId);
    if (!target || target.title === trimmed) return;
    const now = Date.now();
    setThreads((prev) =>
      prev.map((t) =>
        t.id === threadId ? { ...t, title: trimmed, updatedAt: now } : t
      )
    );
    if (canCloudSync && user) {
      void updateCloudThreadMeta(user.uid, threadId, {
        title: trimmed,
        groupId: target.groupId || "",
        clientUpdatedAt: now,
      });
    }
  };

  const handleChangeThreadGroup = (threadId: string, groupId: string) => {
    const now = Date.now();
    const target = threadsRef.current.find((t) => t.id === threadId);
    setThreads((prev) =>
      prev.map((t) => (t.id === threadId ? { ...t, groupId, updatedAt: now } : t))
    );
    if (canCloudSync && user) {
      void updateCloudThreadMeta(user.uid, threadId, {
        title: target?.title || "Nowa rozmowa",
        groupId,
        clientUpdatedAt: now,
      });
    }
  };

  const handleCreateGroup = () => {
    const name = newGroupName.trim().slice(0, 80);
    if (!name) return;
    const now = Date.now();
    const group: ThreadGroup = {
      id: sanitizeFirestoreId(makeId()),
      name,
      createdAt: now,
      updatedAt: now,
    };
    setGroups((prev) => [...prev, group].sort((a, b) => a.name.localeCompare(b.name, "pl")));
    setSelectedGroupFilter(group.id);
    setNewGroupName("");
    setCreatingGroup(false);
    if (canCloudSync && user) {
      void saveCloudGroup(user.uid, group, true);
    }
    showToast(`Utworzono projekt „${group.name}”`, "success");
  };

  const handleDeleteGroup = (groupId: string) => {
    const affectedThreadIds = threads.filter((t) => t.groupId === groupId).map((t) => t.id);
    setGroups((prev) => prev.filter((g) => g.id !== groupId));
    setThreads((prev) =>
      prev.map((t) => (t.groupId === groupId ? { ...t, groupId: "" } : t))
    );
    if (selectedGroupFilter === groupId) {
      setSelectedGroupFilter("__all__");
    }
    if (canCloudSync && user) {
      void deleteCloudGroup(user.uid, groupId, affectedThreadIds);
    }
    showToast("Usunięto projekt (rozmowy zostały)", "info");
  };

  const handleExportMarkdown = async () => {
    if (!activeThread) return;
    let threadToExport = activeThread;
    if (canCloudSync && user && !activeThread.messagesLoaded) {
      const msgs = withoutPendingDeletes(
        activeThread.id,
        await loadCloudThreadMessages(user.uid, activeThread.id)
      );
      threadToExport = { ...activeThread, messages: msgs, messagesLoaded: true };
      setThreads((prev) =>
        prev.map((t) => (t.id === activeThread.id ? threadToExport : t))
      );
    }
    downloadThreadMarkdown(threadToExport, groups, models);
    showToast("Wyeksportowano rozmowę (.md)", "success");
  };

  return {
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
    filteredThreads,
    searchInputRef,
    updateThreadMessages,
    handleSelectThread,
    handleNewChat,
    enterChat,
    handleDeleteThread,
    handleDeleteMessage,
    handleBranchThread,
    startRenameThread,
    commitRenameThread,
    handleChangeThreadGroup,
    handleCreateGroup,
    handleDeleteGroup,
    handleExportMarkdown,
  };
}
