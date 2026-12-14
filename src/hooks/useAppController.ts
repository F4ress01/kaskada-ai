import {
useEffect,
useMemo,
useRef,
useState,
type ClipboardEvent,
type DragEvent,
type FormEvent,
type KeyboardEvent,
} from "react";
import { onAuthStateChanged,type User } from "firebase/auth";
import {
type AccountSettingsSection
} from "../components/AccountSettingsModal";
import { getStoredGitHubToken } from "../services/githubService";
import { type AvailableModel } from "../components/CascadePopover";
import { addUsage,loadUsage,saveUsage,type UsageLedger } from "../utils/usage";
import { extractLatestArtifact } from "../components/MarkdownContent";
import {
auth
} from "../firebase";
import {
hasKeyForProvider,
isModelReady,
resolveActiveModel,
runCascade,
} from "../services/cascade";
import {
deleteCloudGroup,
deleteCloudPreset,
deleteCloudThread,
loadCloudThreadMessages,
loadUserCloudData,
sanitizeFirestoreId,
saveCloudApiKeys,
saveCloudGroup,
saveCloudPreset,
saveCloudUserPreferences,syncCloudThreadFull,
updateCloudThreadMeta
} from "../services/firebaseSync";
import {
fetchAvailableModels,
fetchOllamaLocalModels,
isAbortError,
streamFromModel,
} from "../services/providers";
import type {
ApiHistoryItem,
ApiKeys,
ArtifactItem,
ChatAttachment,
ChatMessage,
ChatThread,
ComparisonEntry,
MessageMeta,
ModelConfig,
ModelFamily,
SwitchMode,
SystemPromptPreset,
ThreadGroup,
} from "../types";
import { MAX_ATTACHMENTS_PER_MESSAGE,parseUploadedFiles } from "../utils/attachments";
import {
calculateMessageCostUsd,
computeThreadCostSummary
} from "../utils/cost";
import { downloadThreadMarkdown } from "../utils/exportMarkdown";
import {
BUILT_IN_PRESETS,
claimLocalData,hasAnyConfiguredProvider,
loadCompareModelIds,
loadCustomPresets,
loadGroups,
loadKeys,
loadModels,
loadSelectedModelId,
loadSwitchMode,
loadSystemPrompt,
loadThreads,
saveCompareModelIds,
saveCustomPresets,
saveGroups,
saveKeys,
saveModels,
saveSelectedModelId,
saveSwitchMode,
saveSystemPrompt,
saveThreads
} from "../utils/storage";

import { useAccountActions } from "./useAccountActions";
import { useGitHubRepo } from "./useGitHubRepo";
import { makeId,threadMatches } from "../utils/chat";

import { QUICK_FAMILIES } from "../data/models";

import { addPendingDeletes,clearPendingDeletes,withoutPendingDeletes } from "../utils/pendingDeletes";

export type AppController = ReturnType<typeof useAppController>;

export function useAppController() {
  const [theme, setTheme] = useState<"dark" | "light">(
    () => (localStorage.getItem("cascade_theme_v1") as "dark" | "light") || "dark"
  );
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth > 900 : true
  );
  const [threadSearch, setThreadSearch] = useState("");
  const [selectedGroupFilter, setSelectedGroupFilter] = useState<string>("__all__");
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [renamingState, setRenamingState] = useState<{
    threadId: string;
    source: "sidebar" | "topbar";
  } | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [systemPromptOpen, setSystemPromptOpen] = useState(false);
  const [presetTitleDraft, setPresetTitleDraft] = useState("");
  const [accountSettingsOpen, setAccountSettingsOpen] = useState(false);
  const [githubModalOpen, setGithubModalOpen] = useState(false);
  const github = useGitHubRepo();
  const { selectedGithubRepo, repoFilesList } = github;
  const [accountSettingsSection, setAccountSettingsSection] =
    useState<AccountSettingsSection>("account");
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [retryMenuMsgId, setRetryMenuMsgId] = useState<string | null>(null);

  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState("");

  const [compareMode, setCompareMode] = useState(false);
  const [compareModelIds, setCompareModelIds] = useState<string[]>(() =>
    loadCompareModelIds()
  );

  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [attachmentNotice, setAttachmentNotice] = useState("");
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const [usage, setUsage] = useState<UsageLedger>(() => loadUsage());
  const [keys, setKeys] = useState<ApiKeys>(() => loadKeys());
  const [models, setModels] = useState<ModelConfig[]>(() => loadModels());
  const [switchMode, setSwitchMode] = useState<SwitchMode>(() => loadSwitchMode());
  const [selectedModelId, setSelectedModelId] = useState<string | null>(() =>
    loadSelectedModelId()
  );
  const [systemPrompt, setSystemPrompt] = useState<string>(() => loadSystemPrompt());
  const [groups, setGroups] = useState<ThreadGroup[]>(() => loadGroups());
  const [customPresets, setCustomPresets] = useState<SystemPromptPreset[]>(() =>
    loadCustomPresets()
  );
  const [threads, setThreads] = useState<ChatThread[]>(() => loadThreads());
  const [activeThreadId, setActiveThreadId] = useState<string | null>(
    () => loadThreads()[0]?.id ?? null
  );
  const [activeArtifact, setActiveArtifact] = useState<ArtifactItem | null>(null);
  const [prompt, setPrompt] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Firebase Auth & User Profile state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [accountNotice, setAccountNotice] = useState("");
  const [profileName, setProfileName] = useState<string>(
    () => localStorage.getItem("cascade_profile_name_v1") || "Użytkownik"
  );
  const [profilePhotoUrl, setProfilePhotoUrl] = useState<string>(
    () => localStorage.getItem("cascade_profile_photo_v1") || ""
  );
  const [loadingThreadMessagesId, setLoadingThreadMessagesId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const prefsSyncTimerRef = useRef<number | null>(null);
  const threadsRef = useRef<ChatThread[]>(threads);
  threadsRef.current = threads;

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? null,
    [threads, activeThreadId]
  );
  const messages = activeThread?.messages ?? [];

  const [cooldownTick, setCooldownTick] = useState(0);
  useEffect(() => {
    const times = models.flatMap((m) => (m.exhausted && m.retryAt && m.retryAt > Date.now() ? [m.retryAt] : []));
    if (times.length === 0) return;
    const timer = window.setTimeout(() => setCooldownTick((n) => n + 1), Math.min(...times) - Date.now() + 50);
    return () => window.clearTimeout(timer);
  }, [models, cooldownTick]);

  const readyModels = useMemo(
    () => models.filter((m) => isModelReady(m, keys)),
    [models, keys, cooldownTick]
  );

  const currentModel = useMemo(
    () => resolveActiveModel(models, keys, switchMode, selectedModelId),
    [models, keys, switchMode, selectedModelId, cooldownTick]
  );

  const allPresets = useMemo(
    () => [...BUILT_IN_PRESETS, ...customPresets],
    [customPresets]
  );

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

  const unsearchedThreads = threads.filter((t) => t.messagesLoaded === false);
  const [searchingCloud, setSearchingCloud] = useState(false);

  const loadThreadsForSearch = async () => {
    if (!user) return;
    setSearchingCloud(true);
    try {
      for (const thread of unsearchedThreads) {
        const loaded = withoutPendingDeletes(thread.id, await loadCloudThreadMessages(user.uid, thread.id));
        setThreads((prev) =>
          prev.map((t) =>
            t.id === thread.id && t.messagesLoaded === false
              ? { ...t, messages: loaded, messagesLoaded: true }
              : t
          )
        );
      }
    } catch {
      setAttachmentNotice("Nie udało się pobrać wszystkich rozmów z chmury.");
    } finally {
      setSearchingCloud(false);
    }
  };

  const activeThreadCost = useMemo(
    () => computeThreadCostSummary(messages, models),
    [messages, models]
  );

  const configuredProvidersCount = useMemo(() => {
    let count = 0;
    if (keys.openai.trim().length > 4) count++;
    if (keys.anthropic.trim().length > 4) count++;
    if (keys.gemini.trim().length > 4) count++;
    if (keys.groq.trim().length > 4) count++;
    if (keys.openrouter.trim().length > 4) count++;
    if (keys.nvidia.trim().length > 4) count++;
    if (keys.mistral.trim().length > 4) count++;
    if (keys.ollamaEnabled) count++;
    return count;
  }, [keys]);

  // Keep valid compareModelIds (prefer up to 3 diverse families when uninitialized)
  useEffect(() => {
    const readyIds = new Set(readyModels.map((m) => m.id));
    const kept = compareModelIds.filter((id) => readyIds.has(id)).slice(0, 3);
    if (kept.length !== compareModelIds.length) {
      setCompareModelIds(kept);
      saveCompareModelIds(kept);
    }
    if (compareMode && kept.length < 2 && readyModels.length >= 2) {
      const picks: string[] = [];
      for (const fam of QUICK_FAMILIES) {
        const found = readyModels.find((m) => m.family === fam && !picks.includes(m.id));
        if (found) picks.push(found.id);
      }
      for (const m of readyModels) {
        if (picks.length >= 3) break;
        if (!picks.includes(m.id)) picks.push(m.id);
      }
      setCompareModelIds(picks.slice(0, 3));
      saveCompareModelIds(picks.slice(0, 3));
    }
  }, [compareMode, readyModels, compareModelIds]);

  const canCloudSync = Boolean(authReady && user && user.emailVerified);

  const hydrateUserFromCloud = async (targetUser: User) => {
    if (!targetUser.emailVerified) {
      setProfileName((prev) => targetUser.displayName || prev || "Użytkownik");
      if (targetUser.photoURL) {
        setProfilePhotoUrl((prev) => prev || targetUser.photoURL || "");
      }
      setAccountNotice(
        "Potwierdź adres e-mail linkiem z wiadomości, aby włączyć synchronizację w chmurze."
      );
      setLoadingThreadMessagesId(null);
      return;
    }

    try {
      setAuthBusy(true);
      setAccountNotice("Synchronizuję konto...");
      const cloud = await loadUserCloudData(targetUser, {
        displayName: profileName,
        photoUrl: profilePhotoUrl,
        theme,
        switchMode,
        selectedModelId,
        systemPrompt,
        keys,
      });

      if (cloud.profile) {
        setProfileName(cloud.profile.displayName || targetUser.displayName || "Użytkownik");
        setProfilePhotoUrl(cloud.profile.photoUrl || targetUser.photoURL || "");
        setTheme(cloud.profile.theme);
        setSwitchMode(cloud.profile.switchMode);
        setSelectedModelId(cloud.profile.selectedModelId);
        setSystemPrompt(cloud.profile.systemPrompt);
        saveSystemPrompt(cloud.profile.systemPrompt);
      }
      if (cloud.keys) {
        setKeys(cloud.keys);
        saveKeys(cloud.keys);
      }
      setGroups(cloud.groups);
      saveGroups(cloud.groups);
      setCustomPresets(cloud.presets);
      saveCustomPresets(cloud.presets);

      if (cloud.threads.length > 0) {
        const firstId = cloud.threads[0].id;
        setThreads(cloud.threads);
        setActiveThreadId(firstId);
        setLoadingThreadMessagesId(firstId);
        const firstMsgs = withoutPendingDeletes(firstId, await loadCloudThreadMessages(targetUser.uid, firstId));
        setThreads((prev) =>
          prev.map((t) =>
            t.id === firstId ? { ...t, messages: firstMsgs, messagesLoaded: true } : t
          )
        );
        setLoadingThreadMessagesId(null);
      } else {
        setThreads([]);
        setActiveThreadId(null);
        setLoadingThreadMessagesId(null);
      }
      setAccountNotice("Zsynchronizowano z kontem.");
    } catch (err) {
      setAccountNotice(
        err instanceof Error ? err.message : "Błąd synchronizacji z kontem."
      );
    } finally {
      setAuthBusy(false);
      setLoadingThreadMessagesId(null);
    }
  };

  // Auth state listener & initial cloud hydration
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setAccountNotice("");
        setLoadingThreadMessagesId(null);
        return;
      }
      if (claimLocalData(nextUser.uid)) {
        window.location.reload();
        return;
      }
      await hydrateUserFromCloud(nextUser);
    });
    return () => unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("cascade_theme_v1", theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem("cascade_profile_name_v1", profileName);
  }, [profileName]);

  useEffect(() => {
    try {
      localStorage.setItem("cascade_profile_photo_v1", profilePhotoUrl);
    } catch {
      // ignore localStorage quota errors
    }
  }, [profilePhotoUrl]);

  useEffect(() => {
    saveModels(models);
  }, [models]);

  useEffect(() => {
    if (!isBusy) {
      saveThreads(threads);
      return;
    }
    const timer = window.setTimeout(() => {
      saveThreads(threads);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [threads, isBusy]);

  useEffect(() => {
    saveGroups(groups);
  }, [groups]);

  useEffect(() => {
    saveCustomPresets(customPresets);
  }, [customPresets]);

  useEffect(() => {
    saveSwitchMode(switchMode);
  }, [switchMode]);

  useEffect(() => {
    saveSelectedModelId(selectedModelId);
  }, [selectedModelId]);

  const lastMessage = messages[messages.length - 1];
  const lastMessageStreamKey = lastMessage
    ? `${lastMessage.id}:${lastMessage.content.length}:${
        lastMessage.comparisons?.map((c) => c.content.length).join(",") ?? ""
      }`
    : "";

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, activeThreadId]);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el || !lastMessageStreamKey) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 180) {
      el.scrollTop = el.scrollHeight;
    }
  }, [lastMessageStreamKey]);

  useEffect(() => {
    if (!isBusy) return;
    setNowTick(Date.now());
    const timer = window.setInterval(() => {
      setNowTick(Date.now());
    }, 200);
    return () => window.clearInterval(timer);
  }, [isBusy]);

  const scheduleCloudPrefSync = (
    partial: Partial<{
      theme: "dark" | "light";
      switchMode: SwitchMode;
      selectedModelId: string;
      systemPrompt: string;
    }>
  ) => {
    if (!canCloudSync || !user) return;
    if (prefsSyncTimerRef.current) {
      window.clearTimeout(prefsSyncTimerRef.current);
    }
    prefsSyncTimerRef.current = window.setTimeout(() => {
      void saveCloudUserPreferences(user.uid, partial).catch(() => {});
    }, 800);
  };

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

  const pendingSyncRef = useRef<Array<{ threadId: string; removed: string[] }>>([]);
  const [syncTick, setSyncTick] = useState(0);

  /** Kolejkuje zapis — wykona się po renderze, więc widzi ostateczny stan wiadomości. */
  const syncThreadAfterTurn = (threadId: string, removedMessageIds: string[] = []) => {
    if (!canCloudSync || !user) return;
    pendingSyncRef.current.push({ threadId, removed: [...removedMessageIds] });
    setSyncTick((n) => n + 1);
  };

  useEffect(() => {
    if (!canCloudSync || !user) return;
    for (const job of pendingSyncRef.current.splice(0)) {
      const removed = addPendingDeletes(job.threadId, job.removed);
      const latest = threadsRef.current.find((t) => t.id === job.threadId);
      if (!latest) continue;
      const messages = latest.messages.map((m) => ({ ...m, streaming: false }));
      syncCloudThreadFull(user.uid, { ...latest, messages }, removed)
        .then(() => clearPendingDeletes(job.threadId, removed))
        .catch(() => {}); // usunięcia zostają w kolejce do następnej udanej synchronizacji
    }
  }, [syncTick]);

  const openAccountSettings = (section: AccountSettingsSection = "account") => {
    setAccountSettingsSection(section);
    setAccountSettingsOpen(true);
  };

  const buildEffectiveSystemPrompt = (basePrompt: string) => {
    const token = getStoredGitHubToken();
    if (!token) return basePrompt;

    const repoHint = selectedGithubRepo
      ? `Domyślne aktywne repozytorium GitHub użytkownika w tym czacie to: "${selectedGithubRepo}".`
      : `Użytkownik ma połączone konto GitHub API. Jeśli wskaże repozytorium w wiadomości (np. "owner/repo" lub samo "repo"), użyj go.`;

    const filesTreeHint =
      selectedGithubRepo && repoFilesList.length > 0
        ? `\nIstniejące pliki w repozytorium "${selectedGithubRepo}" (${repoFilesList.length} plików):\n${repoFilesList.slice(0, 80).map((f) => `- ${f}`).join("\n")}${repoFilesList.length > 80 ? `\n... oraz ${repoFilesList.length - 80} innych plików` : ""}\n`
        : "";

    const githubInstruction = `
[NARZĘDZIA GITHUB]
${repoHint}
${filesTreeHint}
Możesz proponować operacje na repozytorium. Każdą użytkownik musi sam zatwierdzić na karcie — nic nie wykonuje się automatycznie.
Aby zaproponować operację, wygeneruj blok o języku "github-action" z JSON-em.

Odczyt pliku (treść dostaniesz jako załącznik w następnej wiadomości użytkownika):
\`\`\`github-action
{ "action": "read_file", "repo": "${selectedGithubRepo || "owner/repo"}", "path": "ścieżka/do/pliku.ext" }
\`\`\`

Zapis pliku:
\`\`\`github-action
{ "action": "commit", "repo": "${selectedGithubRepo || "owner/repo"}", "path": "ścieżka/do/pliku.ext", "content": "pełna nowa treść pliku", "message": "Zwięzły opis commita" }
\`\`\`

Pull Request:
\`\`\`github-action
{ "action": "pull_request", "repo": "${selectedGithubRepo || "owner/repo"}", "title": "Tytuł", "body": "Opis", "head": "gałąź-ze-zmianami" }
\`\`\`

Nowa gałąź:
\`\`\`github-action
{ "action": "create_branch", "repo": "${selectedGithubRepo || "owner/repo"}", "branch": "nowa-gałąź" }
\`\`\`

Zasady:
- NIGDY nie nadpisuj istniejącego pliku, którego pełnej treści nie widziałeś w tej rozmowie. Najpierw użyj read_file i poczekaj na załącznik.
- "content" to zawsze cały plik, bez skrótów typu "reszta bez zmian".
- Nie podawaj pola "branch" przy commicie, chyba że użytkownik wskaże gałąź — aplikacja zapisze zmiany na osobnej gałęzi.`;

    return basePrompt ? `${basePrompt}\n${githubInstruction}` : githubInstruction.trim();
  };

  const handleSelectThread = async (threadId: string) => {
    if (isBusy) return;
    setActiveThreadId(threadId);
    setActiveArtifact(null);
    setRetryMenuMsgId(null);
    setEditingMsgId(null);
    setRenamingState(null);
    if (typeof window !== "undefined" && window.innerWidth <= 900) {
      setSidebarOpen(false);
    }

    const target = threads.find((t) => t.id === threadId);
    if (canCloudSync && user && target && !target.messagesLoaded) {
      setLoadingThreadMessagesId(threadId);
      try {
        const loadedMsgs = withoutPendingDeletes(threadId, await loadCloudThreadMessages(user.uid, threadId));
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
    setActiveThreadId(null);
    setLoadingThreadMessagesId(null);
    setActiveArtifact(null);
    setModelMenuOpen(false);
    setRetryMenuMsgId(null);
    setEditingMsgId(null);
    setRenamingState(null);
    if (typeof window !== "undefined" && window.innerWidth <= 900) {
      setSidebarOpen(false);
    }
    textareaRef.current?.focus();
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
  };

  const handleSavePreset = () => {
    const title = presetTitleDraft.trim().slice(0, 100);
    const body = systemPrompt.trim().slice(0, 8000);
    if (!title || !body) return;
    const preset: SystemPromptPreset = {
      id: sanitizeFirestoreId(makeId()),
      title,
      prompt: body,
      updatedAt: Date.now(),
    };
    setCustomPresets((prev) => [preset, ...prev]);
    setPresetTitleDraft("");
    if (canCloudSync && user) {
      void saveCloudPreset(user.uid, preset, true);
    }
  };

  const handleDeletePreset = (presetId: string) => {
    setCustomPresets((prev) => prev.filter((p) => p.id !== presetId));
    if (canCloudSync && user) {
      void deleteCloudPreset(user.uid, presetId);
    }
  };

  const handleApplyPreset = (preset: SystemPromptPreset) => {
    setSystemPrompt(preset.prompt);
    saveSystemPrompt(preset.prompt);
    scheduleCloudPrefSync({ systemPrompt: preset.prompt });
  };

  const handleCopyMessage = async (msgId: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMsgId(msgId);
      setTimeout(() => setCopiedMsgId(null), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSelectModel = (modelId: string) => {
    if (isBusy) return;
    setSelectedModelId(modelId);
    setSwitchMode("manual");
    setModelMenuOpen(false);
    scheduleCloudPrefSync({ selectedModelId: modelId, switchMode: "manual" });
  };

  const handleQuickFamilySwitch = (family: ModelFamily) => {
    if (isBusy) return;
    const readyInFamily = models.find((m) => m.family === family && isModelReady(m, keys));
    if (readyInFamily) {
      setSelectedModelId(readyInFamily.id);
      setSwitchMode("manual");
      scheduleCloudPrefSync({ selectedModelId: readyInFamily.id, switchMode: "manual" });
      return;
    }
    openAccountSettings("keys");
  };

  const handleUnlockModel = (modelId: string) => {
    setModels((prev) =>
      prev.map((m) => (m.id === modelId ? { ...m, exhausted: false, exhaustReason: "" } : m))
    );
  };

  const recordUsage = (model: ModelConfig, meta: MessageMeta) => {
    setUsage((prev) => {
      const next = addUsage(prev, calculateMessageCostUsd(meta, model), meta.tokens);
      saveUsage(next);
      return next;
    });
  };

  const handleFetchModels = async (): Promise<AvailableModel[]> => {
    const providers = (Object.keys(keys) as Array<keyof ApiKeys>).filter(
      (p): p is Exclude<keyof ApiKeys, "ollamaEnabled"> => p !== "ollamaEnabled" && hasKeyForProvider(p, keys)
    );
    if (providers.length === 0) throw new Error("Najpierw dodaj klucz API.");
    const results = await Promise.allSettled(
      providers.map(async (provider) =>
        (await fetchAvailableModels(provider, keys[provider])).map((id) => ({ provider, id }))
      )
    );
    const found = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
    const failed = results.find((r) => r.status === "rejected");
    if (found.length === 0 && failed?.status === "rejected") throw failed.reason;
    return found;
  };

  const handleSaveKeys = (newKeys: ApiKeys) => {
    setKeys(newKeys);
    saveKeys(newKeys);
    if (canCloudSync && user) {
      void saveCloudApiKeys(user.uid, newKeys);
    }
    if (hasAnyConfiguredProvider(newKeys)) {
      const currentValid =
        selectedModelId &&
        models.some((m) => m.id === selectedModelId && hasKeyForProvider(m.provider, newKeys));
      if (!currentValid) {
        const firstReady = models.find(
          (m) => hasKeyForProvider(m.provider, newKeys) && m.enabled
        );
        if (firstReady) {
          setSelectedModelId(firstReady.id);
          scheduleCloudPrefSync({ selectedModelId: firstReady.id });
        }
      }
    }
    setAccountSettingsOpen(false);
  };

  const handleDetectOllama = async () => {
    const installed = await fetchOllamaLocalModels();
    if (installed.length === 0) {
      throw new Error(
        "Ollama działa, ale nie ma jeszcze pobranych modeli (użyj np. ollama pull qwen3)."
      );
    }
    setModels((prev) => {
      const withoutOllama = prev.filter((m) => m.provider !== "ollama");
      const detected: ModelConfig[] = installed.map((name) => ({
        id: name,
        name: `Ollama: ${name}`,
        provider: "ollama",
        family: "Inne",
        note: "Model lokalny",
        usedTokens: 0,
        unknownTokenResponses: 0,
        exhausted: false,
        exhaustReason: "",
        enabled: true,
        isFree: true,
        inputPer1MUsd: 0,
        outputPer1MUsd: 0,
      }));
      return [...withoutOllama, ...detected];
    });
  };

  const handleFilesAdded = async (files: FileList | File[]) => {
    setAttachmentNotice("");
    const { attachments, errors } = await parseUploadedFiles(files, pendingAttachments.length);
    if (attachments.length > 0) {
      setPendingAttachments((prev) => [...prev, ...attachments]);
    }
    if (errors.length > 0) {
      setAttachmentNotice(errors[0]);
    }
  };

  const addRepoFileAttachment = (path: string, content: string): string | null => {
    if (content.length > 200_000) return "Plik jest za duży, aby przekazać go modelowi w całości.";
    if (pendingAttachments.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
      return `Maksymalnie ${MAX_ATTACHMENTS_PER_MESSAGE} załączniki na wiadomość.`;
    }
    setPendingAttachments((prev) => [
      ...prev.filter((a) => a.name !== path),
      {
        id: makeId(),
        name: path,
        mimeType: "text/plain",
        kind: "text",
        size: new Blob([content]).size,
        textContent: content,
      },
    ]);
    return null;
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const imageFiles: File[] = [];
    for (const item of items) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const f = item.getAsFile();
        if (f) imageFiles.push(f);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void handleFilesAdded(imageFiles);
    }
  };

  const handleDrop = (e: DragEvent<HTMLFormElement>) => {
    e.preventDefault();
    setIsDraggingOver(false);
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      void handleFilesAdded(e.dataTransfer.files);
    }
  };

  const buildApiHistoryFromMessages = (list: ChatMessage[]): ApiHistoryItem[] => {
    const result: ApiHistoryItem[] = [];
    for (const m of list) {
      if (m.kind === "user") {
        result.push({
          role: "user",
          content: m.content,
          attachments: m.attachments,
        });
      } else if (m.kind === "assistant" && m.content.trim()) {
        result.push({
          role: "assistant",
          content: m.content,
        });
      } else if (m.kind === "assistant-compare" && m.comparisons?.length) {
        const chosen =
          m.comparisons.find((c) => c.id === m.selectedCompareId && !c.error) ||
          m.comparisons.find((c) => !c.error && c.content.trim());
        if (chosen) {
          result.push({
            role: "assistant",
            content: chosen.content,
          });
        }
      }
    }
    return result;
  };

  const executeSingleResponse = async ({
    threadId,
    assistantMsgId,
    historyForApi,
    forcedModelId,
    forcedSwitchMode,
    removedMessageIds = [],
  }: {
    threadId: string;
    assistantMsgId: string;
    historyForApi: ApiHistoryItem[];
    forcedModelId?: string | null;
    forcedSwitchMode?: SwitchMode;
    removedMessageIds?: string[];
  }) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setIsBusy(true);

    try {
      await runCascade({
        list: models,
        keys,
        switchMode: forcedSwitchMode ?? switchMode,
        selectedModelId: forcedModelId !== undefined ? forcedModelId : selectedModelId,
        history: historyForApi,
        systemPrompt: buildEffectiveSystemPrompt(systemPrompt),
        signal: controller.signal,
        onModelStart: (startedModel) => {
          const startedAt = Date.now();
          setNowTick(startedAt);
          updateThreadMessages(threadId, (prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    content: "",
                    streaming: true,
                    streamingModelName: startedModel.name,
                    streamingProvider: startedModel.provider,
                    streamingStartedAt: startedAt,
                  }
                : m
            )
          );
        },
        onChunk: (partial) => {
          updateThreadMessages(threadId, (prev) =>
            prev.map((m) => (m.id === assistantMsgId ? { ...m, content: partial } : m))
          );
        },
        onSuccess: ({ model, reply, tokens, inputTokens, outputTokens, ms }) => {
          recordUsage(model, { modelName: model.name, provider: model.provider, tokens, inputTokens, outputTokens, ms });
          updateThreadMessages(threadId, (prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    content: reply,
                    streaming: false,
                    meta: {
                      modelName: model.name,
                      provider: model.provider,
                      tokens,
                      inputTokens,
                      outputTokens,
                      ms,
                    },
                  }
                : m
            )
          );
          const autoArtifact = extractLatestArtifact(reply);
          if (autoArtifact) setActiveArtifact(autoArtifact);
        },
        onAborted: (partial, model) => {
          updateThreadMessages(threadId, (prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    content: partial || "(Generowanie zatrzymane)",
                    streaming: false,
                    meta: {
                      modelName: `${model.name} (przerwano)`,
                      provider: model.provider,
                      tokens: null,
                      inputTokens: null,
                      outputTokens: null,
                      ms: 0,
                    },
                  }
                : m
            )
          );
        },
        onSwitch: (notice) => {
          updateThreadMessages(threadId, (prev) => [
            ...prev,
            { id: makeId(), kind: "system-switch", content: notice },
          ]);
        },
        onError: (errMsg) => {
          removedMessageIds.push(assistantMsgId);
          updateThreadMessages(threadId, (prev) => [
            ...prev.filter((m) => m.id !== assistantMsgId),
            { id: makeId(), kind: "system-error", content: errMsg },
          ]);
        },
        onModelsMutated: (updatedList) => {
          setModels(updatedList);
        },
      });
    } finally {
      abortRef.current = null;
      setIsBusy(false);
      syncThreadAfterTurn(threadId, removedMessageIds);
      textareaRef.current?.focus();
    }
  };

  const executeCompareResponse = async ({
    threadId,
    compareMsgId,
    compareModels,
    historyForApi,
    removedMessageIds = [],
  }: {
    threadId: string;
    compareMsgId: string;
    compareModels: ModelConfig[];
    historyForApi: ApiHistoryItem[];
    removedMessageIds?: string[];
  }) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setIsBusy(true);

    try {
      await Promise.all(
        compareModels.map(async (model, idx) => {
          const entryId = `cmp-${idx}-${sanitizeFirestoreId(model.id).slice(0, 24)}`;
          try {
            const result = await streamFromModel({
              model,
              history: historyForApi,
              systemPrompt: buildEffectiveSystemPrompt(systemPrompt),
              keys,
              signal: controller.signal,
              onChunk: (partial) => {
                updateThreadMessages(threadId, (prev) =>
                  prev.map((m) =>
                    m.id === compareMsgId && m.comparisons
                      ? {
                          ...m,
                          comparisons: m.comparisons.map((c) =>
                            c.id === entryId ? { ...c, content: partial } : c
                          ),
                        }
                      : m
                  )
                );
              },
            });

            recordUsage(model, {
              modelName: model.name,
              provider: model.provider,
              tokens: result.tokens,
              inputTokens: result.inputTokens,
              outputTokens: result.outputTokens,
              ms: result.ms,
            });
            setModels((prev) =>
              prev.map((m) =>
                m.id === model.id
                  ? {
                      ...m,
                      usedTokens:
                        result.tokens !== null ? m.usedTokens + result.tokens : m.usedTokens,
                      unknownTokenResponses:
                        result.tokens === null
                          ? m.unknownTokenResponses + 1
                          : m.unknownTokenResponses,
                    }
                  : m
              )
            );

            updateThreadMessages(threadId, (prev) =>
              prev.map((m) =>
                m.id === compareMsgId && m.comparisons
                  ? {
                      ...m,
                      comparisons: m.comparisons.map((c) =>
                        c.id === entryId
                          ? {
                              ...c,
                              content: result.reply,
                              streaming: false,
                              meta: {
                                modelName: model.name,
                                provider: model.provider,
                                tokens: result.tokens,
                                inputTokens: result.inputTokens,
                                outputTokens: result.outputTokens,
                                ms: result.ms,
                              },
                            }
                          : c
                      ),
                    }
                  : m
              )
            );
          } catch (err) {
            const msg = isAbortError(err)
              ? "(Generowanie zatrzymane)"
              : err instanceof Error
                ? err.message
                : "Nieznany błąd";
            updateThreadMessages(threadId, (prev) =>
              prev.map((m) =>
                m.id === compareMsgId && m.comparisons
                  ? {
                      ...m,
                      comparisons: m.comparisons.map((c) =>
                        c.id === entryId
                          ? {
                              ...c,
                              streaming: false,
                              error: isAbortError(err) ? undefined : msg,
                              content: isAbortError(err) ? c.content || msg : c.content,
                            }
                          : c
                      ),
                    }
                  : m
              )
            );
          }
        })
      );
    } finally {
      abortRef.current = null;
      setIsBusy(false);
      syncThreadAfterTurn(threadId, removedMessageIds);
      textareaRef.current?.focus();
    }
  };

  const sendText = async (rawText: string) => {
    if (isBusy) return;
    const text = rawText.trim();
    const attachmentsToSend = [...pendingAttachments];
    if (!text && attachmentsToSend.length === 0) return;
    if (activeThread && activeThread.messagesLoaded === false) {
      // Bez pełnej historii nie dopisujemy wiadomości — zepsułoby to kolejność w chmurze.
      void handleSelectThread(activeThread.id);
      setAttachmentNotice("Wczytuję historię rozmowy — wyślij ponownie za chwilę.");
      return;
    }

    const selectedCompareModels = compareModelIds
      .map((id) => readyModels.find((m) => m.id === id))
      .filter((m): m is ModelConfig => Boolean(m));

    if (compareMode) {
      if (selectedCompareModels.length < 2) {
        if (readyModels.length < 2) {
          openAccountSettings("keys");
        } else {
          setAttachmentNotice("Wybierz co najmniej 2 modele do porównania.");
        }
        return;
      }
    } else if (!currentModel) {
      openAccountSettings("keys");
      return;
    }

    const userMsg: ChatMessage = {
      id: makeId(),
      kind: "user",
      content: text || "(Wysłano załącznik)",
      ...(attachmentsToSend.length > 0 ? { attachments: attachmentsToSend } : {}),
    };

    const targetThreadId = activeThreadId ?? makeId();
    const existingMessages = activeThread?.messages ?? [];
    const historyForApi: ApiHistoryItem[] = [
      ...buildApiHistoryFromMessages(existingMessages),
      {
        role: "user",
        content: userMsg.content,
        attachments: attachmentsToSend,
      },
    ];

    setPrompt("");
    setPendingAttachments([]);
    setAttachmentNotice("");
    setModelMenuOpen(false);
    setRetryMenuMsgId(null);
    if (textareaRef.current) textareaRef.current.style.height = "auto";

    if (compareMode) {
      const compareMsgId = makeId();
      const compareStartedAt = Date.now();
      setNowTick(compareStartedAt);
      const compareEntries: ComparisonEntry[] = selectedCompareModels.map((m, idx) => ({
        id: `cmp-${idx}-${sanitizeFirestoreId(m.id).slice(0, 24)}`,
        modelId: m.id,
        modelName: m.name,
        provider: m.provider,
        content: "",
        streaming: true,
        startedAt: compareStartedAt,
      }));
      const comparePlaceholder: ChatMessage = {
        id: compareMsgId,
        kind: "assistant-compare",
        content: "",
        comparisons: compareEntries,
        selectedCompareId: compareEntries[0]?.id,
      };

      if (!activeThreadId) {
        const titleSource = text || attachmentsToSend[0]?.name || "Porównanie";
        const title = titleSource.slice(0, 42) + (titleSource.length > 42 ? "…" : "");
        const defaultGroup =
          selectedGroupFilter !== "__all__" && selectedGroupFilter !== "__ungrouped__"
            ? selectedGroupFilter
            : "";
        setThreads((prev) => [
          {
            id: targetThreadId,
            title,
            groupId: defaultGroup,
            updatedAt: Date.now(),
            messagesLoaded: true,
            messages: [userMsg, comparePlaceholder],
          },
          ...prev,
        ]);
        setActiveThreadId(targetThreadId);
      } else {
        updateThreadMessages(targetThreadId, (prev) => [
          ...prev,
          userMsg,
          comparePlaceholder,
        ]);
      }

      await executeCompareResponse({
        threadId: targetThreadId,
        compareMsgId,
        compareModels: selectedCompareModels,
        historyForApi,
      });
      return;
    }

    const assistantMsgId = makeId();
    const initialStartedAt = Date.now();
    setNowTick(initialStartedAt);
    const assistantPlaceholder: ChatMessage = {
      id: assistantMsgId,
      kind: "assistant",
      content: "",
      streaming: true,
      streamingModelName: currentModel?.name,
      streamingProvider: currentModel?.provider,
      streamingStartedAt: initialStartedAt,
    };

    if (!activeThreadId) {
      const titleSource = text || attachmentsToSend[0]?.name || "Nowa rozmowa";
      const title = titleSource.slice(0, 42) + (titleSource.length > 42 ? "…" : "");
      const defaultGroup =
        selectedGroupFilter !== "__all__" && selectedGroupFilter !== "__ungrouped__"
          ? selectedGroupFilter
          : "";
      setThreads((prev) => [
        {
          id: targetThreadId,
          title,
          groupId: defaultGroup,
          updatedAt: Date.now(),
          messagesLoaded: true,
          messages: [userMsg, assistantPlaceholder],
        },
        ...prev,
      ]);
      setActiveThreadId(targetThreadId);
    } else {
      updateThreadMessages(targetThreadId, (prev) => [
        ...prev,
        userMsg,
        assistantPlaceholder,
      ]);
    }

    await executeSingleResponse({
      threadId: targetThreadId,
      assistantMsgId,
      historyForApi,
    });
  };

  const handleRetryWithModel = async (assistantMsgId: string, model: ModelConfig) => {
    if (isBusy || !activeThread) return;
    const msgIdx = activeThread.messages.findIndex((m) => m.id === assistantMsgId);
    if (msgIdx < 0) return;

    // Find preceding user message
    let userIdx = msgIdx - 1;
    while (userIdx >= 0 && activeThread.messages[userIdx].kind !== "user") {
      userIdx--;
    }
    if (userIdx < 0) return;

    const historySlice = activeThread.messages.slice(0, userIdx + 1);
    const removedMessageIds = activeThread.messages
      .slice(msgIdx + 1)
      .map((m) => m.id);
    const historyForApi = buildApiHistoryFromMessages(historySlice);

    setRetryMenuMsgId(null);
    const retryStartedAt = Date.now();
    setNowTick(retryStartedAt);
    updateThreadMessages(activeThread.id, (prev) => [
      ...prev.slice(0, msgIdx),
      {
        id: assistantMsgId,
        kind: "assistant",
        content: "",
        streaming: true,
        streamingModelName: model.name,
        streamingProvider: model.provider,
        streamingStartedAt: retryStartedAt,
      },
    ]);

    await executeSingleResponse({
      threadId: activeThread.id,
      assistantMsgId,
      historyForApi,
      forcedModelId: model.id,
      forcedSwitchMode: "manual",
      removedMessageIds,
    });
  };

  const handleSaveEditedPrompt = async (userMsgId: string) => {
    if (isBusy || !activeThread) return;
    const trimmed = editingDraft.trim();
    if (!trimmed) return;

    const userIdx = activeThread.messages.findIndex((m) => m.id === userMsgId);
    if (userIdx < 0) return;

    const originalUserMsg = activeThread.messages[userIdx];
    const updatedUserMsg: ChatMessage = {
      ...originalUserMsg,
      content: trimmed,
    };
    const priorMessages = activeThread.messages.slice(0, userIdx);
    const removedMessageIds = activeThread.messages
      .slice(userIdx + 1)
      .map((m) => m.id);
    const historyForApi = buildApiHistoryFromMessages([
      ...priorMessages,
      updatedUserMsg,
    ]);

    setEditingMsgId(null);
    setEditingDraft("");

    const selectedCompareModels = compareModelIds
      .map((id) => readyModels.find((m) => m.id === id))
      .filter((m): m is ModelConfig => Boolean(m));

    if (compareMode && selectedCompareModels.length >= 2) {
      const compareMsgId = makeId();
      const compareStartedAt = Date.now();
      setNowTick(compareStartedAt);
      const compareEntries: ComparisonEntry[] = selectedCompareModels.map((m, idx) => ({
        id: `cmp-${idx}-${sanitizeFirestoreId(m.id).slice(0, 24)}`,
        modelId: m.id,
        modelName: m.name,
        provider: m.provider,
        content: "",
        streaming: true,
        startedAt: compareStartedAt,
      }));
      const comparePlaceholder: ChatMessage = {
        id: compareMsgId,
        kind: "assistant-compare",
        content: "",
        comparisons: compareEntries,
        selectedCompareId: compareEntries[0]?.id,
      };
      updateThreadMessages(activeThread.id, () => [
        ...priorMessages,
        updatedUserMsg,
        comparePlaceholder,
      ]);
      await executeCompareResponse({
        threadId: activeThread.id,
        compareMsgId,
        compareModels: selectedCompareModels,
        historyForApi,
        removedMessageIds,
      });
      return;
    }

    if (!currentModel) {
      openAccountSettings("keys");
      return;
    }

    const assistantMsgId = makeId();
    const editStartedAt = Date.now();
    setNowTick(editStartedAt);
    updateThreadMessages(activeThread.id, () => [
      ...priorMessages,
      updatedUserMsg,
      {
        id: assistantMsgId,
        kind: "assistant",
        content: "",
        streaming: true,
        streamingModelName: currentModel.name,
        streamingProvider: currentModel.provider,
        streamingStartedAt: editStartedAt,
      },
    ]);

    await executeSingleResponse({
      threadId: activeThread.id,
      assistantMsgId,
      historyForApi,
      removedMessageIds,
    });
  };

  const handleSelectCompareWinner = (msgId: string, entryId: string) => {
    if (!activeThread) return;
    updateThreadMessages(activeThread.id, (prev) =>
      prev.map((m) => (m.id === msgId ? { ...m, selectedCompareId: entryId } : m))
    );
    const targetMsg = activeThread.messages.find((m) => m.id === msgId);
    const entry = targetMsg?.comparisons?.find((c) => c.id === entryId);
    if (entry) {
      setSelectedModelId(entry.modelId);
      setSwitchMode("manual");
      scheduleCloudPrefSync({ selectedModelId: entry.modelId, switchMode: "manual" });
    }
    setTimeout(() => {
      syncThreadAfterTurn(activeThread.id);
    }, 50);
  };

  const handleToggleCompareModel = (modelId: string) => {
    if (isBusy) return;
    setCompareModelIds((prev) => {
      let next: string[];
      if (prev.includes(modelId)) {
        next = prev.filter((id) => id !== modelId);
      } else {
        next = [...prev, modelId].slice(-3);
      }
      saveCompareModelIds(next);
      return next;
    });
  };

  const handleExportMarkdown = async () => {
    if (!activeThread) return;
    let threadToExport = activeThread;
    if (canCloudSync && user && !activeThread.messagesLoaded) {
      const msgs = withoutPendingDeletes(activeThread.id, await loadCloudThreadMessages(user.uid, activeThread.id));
      threadToExport = { ...activeThread, messages: msgs, messagesLoaded: true };
      setThreads((prev) =>
        prev.map((t) => (t.id === activeThread.id ? threadToExport : t))
      );
    }
    downloadThreadMarkdown(threadToExport, groups, models);
  };

  const accountActions = useAccountActions({
    user,
    canCloudSync,
    abortRef,
    setUser,
    setAuthBusy,
    setAccountNotice,
    setProfileName,
    setProfilePhotoUrl,
    hydrateUserFromCloud,
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendText(prompt);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void sendText(prompt);
    }
  };

  return {
    attachmentNotice,
    setAttachmentNotice,
    ...accountActions,
    ...github,
    theme,
    setTheme,
    sidebarOpen,
    setSidebarOpen,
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
    modelMenuOpen,
    setModelMenuOpen,
    systemPromptOpen,
    setSystemPromptOpen,
    presetTitleDraft,
    setPresetTitleDraft,
    accountSettingsOpen,
    setAccountSettingsOpen,
    githubModalOpen,
    setGithubModalOpen,
    accountSettingsSection,
    copiedMsgId,
    retryMenuMsgId,
    setRetryMenuMsgId,
    editingMsgId,
    setEditingMsgId,
    editingDraft,
    setEditingDraft,
    compareMode,
    setCompareMode,
    compareModelIds,
    pendingAttachments,
    setPendingAttachments,
    isDraggingOver,
    setIsDraggingOver,
    usage,
    keys,
    models,
    setModels,
    switchMode,
    setSwitchMode,
    systemPrompt,
    setSystemPrompt,
    groups,
    threads,
    activeThreadId,
    activeArtifact,
    setActiveArtifact,
    prompt,
    setPrompt,
    isBusy,
    nowTick,
    user,
    authReady,
    authBusy,
    accountNotice,
    profileName,
    profilePhotoUrl,
    loadingThreadMessagesId,
    abortRef,
    chatEndRef,
    chatScrollRef,
    textareaRef,
    fileInputRef,
    activeThread,
    messages,
    readyModels,
    currentModel,
    allPresets,
    filteredThreads,
    unsearchedThreads,
    searchingCloud,
    loadThreadsForSearch,
    activeThreadCost,
    configuredProvidersCount,
    canCloudSync,
    scheduleCloudPrefSync,
    openAccountSettings,
    handleSelectThread,
    handleNewChat,
    handleDeleteThread,
    startRenameThread,
    commitRenameThread,
    handleChangeThreadGroup,
    handleCreateGroup,
    handleDeleteGroup,
    handleSavePreset,
    handleDeletePreset,
    handleApplyPreset,
    handleCopyMessage,
    handleSelectModel,
    handleQuickFamilySwitch,
    handleUnlockModel,
    handleFetchModels,
    handleSaveKeys,
    handleDetectOllama,
    handleFilesAdded,
    addRepoFileAttachment,
    handlePaste,
    handleDrop,
    sendText,
    handleRetryWithModel,
    handleSaveEditedPrompt,
    handleSelectCompareWinner,
    handleToggleCompareModel,
    handleExportMarkdown,
    handleSubmit,
    handleKeyDown,
  };
}
