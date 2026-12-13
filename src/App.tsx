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
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  ArrowUp,
  Check,
  ChevronDown,
  Columns2,
  Copy,
  Download,
  FileText,
  Folder,
  FolderPlus,
  Paperclip,
  PanelLeft,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  UserCog,
  X,
  Github,
} from "lucide-react";
import {
  AccountSettingsModal,
  type AccountSettingsSection,
} from "./components/AccountSettingsModal";
import { GitHubManagerModal } from "./components/GitHubManagerModal";
import {
  fetchRepoTree,
  getFileContent,
  getStoredGitHubToken,
} from "./services/githubService";
import { ArtifactsPanel } from "./components/ArtifactsPanel";
import { CascadePopover } from "./components/CascadePopover";
import { extractLatestArtifact, MarkdownContent } from "./components/MarkdownContent";
import { getProviderTone, ProviderLogo } from "./components/ProviderLogo";
import {
  auth,
  formatFirebaseAuthError,
  registerWithEmail,
  requestAccountEmailChange,
  resendVerificationEmail,
  sendPasswordReset,
  signInWithEmail,
  signInWithGithubPopup,
  signInWithGooglePopup,
  signOutFirebase,
  updateAuthProfileDetails,
} from "./firebase";
import {
  hasKeyForProvider,
  isModelReady,
  resolveActiveModel,
  runCascade,
} from "./services/cascade";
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
  saveCloudUserPreferences,
  saveCloudUserProfileFields,
  syncCloudThreadFull,
  updateCloudThreadMeta,
} from "./services/firebaseSync";
import {
  fetchOllamaLocalModels,
  isAbortError,
  streamFromModel,
} from "./services/providers";
import type {
  ApiHistoryItem,
  ApiKeys,
  ArtifactItem,
  ChatAttachment,
  ChatMessage,
  ChatThread,
  ComparisonEntry,
  ModelConfig,
  ModelFamily,
  SwitchMode,
  SystemPromptPreset,
  ThreadGroup,
} from "./types";
import { formatBytes, parseUploadedFiles } from "./utils/attachments";
import {
  computeThreadCostSummary,
  formatDuration,
  formatMessageCostLabel,
  formatUsdPln,
} from "./utils/cost";
import { downloadThreadMarkdown } from "./utils/exportMarkdown";
import {
  BUILT_IN_PRESETS,
  hasAnyConfiguredProvider,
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
  saveThreads,
} from "./utils/storage";

function makeId(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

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

const STARTER_PROMPTS = [
  "Porównaj w tabeli React, Vue i Svelte pod kątem wydajności",
  "Napisz interaktywny konwerter jednostek w HTML z podglądem",
  "Wyjaśnij różnicę między async/await a Promises w TypeScript",
];

const QUICK_FAMILIES: ModelFamily[] = ["GPT", "Claude", "Gemini"];

const PROVIDER_CARDS: Array<{
  family: ModelFamily;
  providerName: string;
  modelsHint: string;
}> = [
  { family: "GPT", providerName: "OpenAI", modelsHint: "GPT-4.1 · GPT-4o · o4-mini" },
  { family: "Claude", providerName: "Anthropic", modelsHint: "Claude Sonnet 4 · 3.7 · Haiku" },
  { family: "Gemini", providerName: "Google", modelsHint: "Gemini 4 Hydrogen · Neon · Lite" },
];

export function App() {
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
  const [selectedGithubRepo, setSelectedGithubRepo] = useState<string>(
    () => localStorage.getItem("kaskada_active_github_repo") || ""
  );
  const [repoFilesList, setRepoFilesList] = useState<string[]>([]);
  const [repoFilesPickerOpen, setRepoFilesPickerOpen] = useState(false);
  const [repoFilesFilter, setRepoFilesFilter] = useState("");
  const [loadingRepoFile, setLoadingRepoFile] = useState(false);

  useEffect(() => {
    const token = getStoredGitHubToken();
    if (token && selectedGithubRepo) {
      const parts = selectedGithubRepo.split("/");
      if (parts.length === 2) {
        fetchRepoTree(token, parts[0], parts[1])
          .then((tree) => {
            if (tree.length > 0) setRepoFilesList(tree);
          })
          .catch(() => {});
      }
    } else {
      setRepoFilesList([]);
    }
  }, [selectedGithubRepo]);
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

  const readyModels = useMemo(
    () => models.filter((m) => isModelReady(m, keys)),
    [models, keys]
  );

  const currentModel = useMemo(
    () => resolveActiveModel(models, keys, switchMode, selectedModelId),
    [models, keys, switchMode, selectedModelId]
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
      if (q && !t.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [threads, threadSearch, selectedGroupFilter]);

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
        const firstMsgs = await loadCloudThreadMessages(targetUser.uid, firstId);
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

  const syncThreadAfterTurn = async (
    threadId: string,
    removedMessageIds: string[] = []
  ) => {
    if (!canCloudSync || !user) return;
    const latest = threadsRef.current.find((t) => t.id === threadId);
    if (!latest) return;
    const cleanedMessages = latest.messages.map((m) => ({ ...m, streaming: false }));
    try {
      await syncCloudThreadFull(
        user.uid,
        { ...latest, messages: cleanedMessages },
        removedMessageIds
      );
    } catch {
      // Errors surfaced via handleFirestoreError logs
    }
  };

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
[NARZĘDZIA GITHUB - EDYCJA KODU, COMMITY, PR, GAŁĘZIE I ODCZYT PLIKÓW]
${repoHint}
${filesTreeHint}
Posiadasz uprawnienia do tworzenia commitów, dodawania nowych plików, edycji istniejących plików, tworzenia gałęzi (branches), otwierania Pull Requestów (PR) oraz odczytu zawartości plików w repozytorium użytkownika.
Gdy użytkownik prosi o edycję kodu w repozytorium, dodanie commita, odczyt pliku lub utworzenie Pull Requesta:
ZAWSZE wygeneruj blok o języku "github-action" w formacie JSON:

Dla edycji pliku lub commita:
\`\`\`github-action
{
  "action": "commit",
  "repo": "${selectedGithubRepo || "owner/repo"}",
  "path": "ścieżka/do/pliku.ext",
  "content": "dokładna pełna nowa treść pliku po Twoich zmianach",
  "message": "Zwięzły opis commita",
  "branch": "main"
}
\`\`\`

Dla odczytania zawartości istniejącego pliku z repozytorium:
\`\`\`github-action
{
  "action": "read_file",
  "repo": "${selectedGithubRepo || "owner/repo"}",
  "path": "ścieżka/do/pliku.ext"
}
\`\`\`

Dla utworzenia Pull Requesta:
\`\`\`github-action
{
  "action": "pull_request",
  "repo": "${selectedGithubRepo || "owner/repo"}",
  "title": "Tytuł Pull Requesta",
  "body": "Opis proponowanych zmian w PR",
  "head": "nazwa-gałęzi-ze-zmianami",
  "base": "main"
}
\`\`\`

Dla utworzenia nowej gałęzi (branch):
\`\`\`github-action
{
  "action": "create_branch",
  "repo": "${selectedGithubRepo || "owner/repo"}",
  "branch": "nowa-gałąź",
  "fromBranch": "main"
}
\`\`\`
Aplikacja Kaskada AI automatycznie wyświetli interaktywną kartę podglądu z przyciskiem do natychmiastowego wykonania tej akcji na GitHubie jednym kliknięciem.`;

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
        const loadedMsgs = await loadCloudThreadMessages(user.uid, threadId);
        setThreads((prev) =>
          prev.map((t) =>
            t.id === threadId
              ? { ...t, messages: loadedMsgs, messagesLoaded: true }
              : t
          )
        );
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
      await syncThreadAfterTurn(threadId, removedMessageIds);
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
      await syncThreadAfterTurn(threadId, removedMessageIds);
      textareaRef.current?.focus();
    }
  };

  const sendText = async (rawText: string) => {
    if (isBusy) return;
    const text = rawText.trim();
    const attachmentsToSend = [...pendingAttachments];
    if (!text && attachmentsToSend.length === 0) return;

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
      void syncThreadAfterTurn(activeThread.id);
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
      const msgs = await loadCloudThreadMessages(user.uid, activeThread.id);
      threadToExport = { ...activeThread, messages: msgs, messagesLoaded: true };
      setThreads((prev) =>
        prev.map((t) => (t.id === activeThread.id ? threadToExport : t))
      );
    }
    downloadThreadMarkdown(threadToExport, groups, models);
  };

  const handleGoogleSignIn = async () => {
    setAuthBusy(true);
    setAccountNotice("");
    try {
      await signInWithGooglePopup();
    } catch (err) {
      setAccountNotice(formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGithubSignIn = async () => {
    setAuthBusy(true);
    setAccountNotice("");
    try {
      await signInWithGithubPopup();
    } catch (err) {
      setAccountNotice(formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleEmailSignIn = async (email: string, password: string) => {
    setAuthBusy(true);
    setAccountNotice("");
    try {
      await signInWithEmail(email, password);
    } catch (err) {
      throw new Error(formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleEmailRegister = async (email: string, password: string, displayName: string) => {
    setAuthBusy(true);
    setAccountNotice("");
    try {
      await registerWithEmail(email, password, displayName);
      if (displayName.trim()) {
        setProfileName(displayName.trim().slice(0, 120));
      }
    } catch (err) {
      throw new Error(formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleResetPassword = async (email: string) => {
    setAuthBusy(true);
    try {
      await sendPasswordReset(email);
    } catch (err) {
      throw new Error(formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleResendVerification = async () => {
    setAuthBusy(true);
    try {
      await resendVerificationEmail();
      setAccountNotice("Wysłano nowy link weryfikacyjny na Twój adres e-mail.");
    } catch (err) {
      setAccountNotice(formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRefreshAuth = async () => {
    if (!auth.currentUser) return;
    setAuthBusy(true);
    try {
      await auth.currentUser.reload();
      const refreshed = auth.currentUser;
      setUser(refreshed ? ({ ...refreshed } as User) : null);
      if (refreshed?.emailVerified) {
        await hydrateUserFromCloud(refreshed);
      } else {
        setAccountNotice("Adres e-mail nadal oczekuje na kliknięcie linku weryfikacyjnego.");
      }
    } catch (err) {
      setAccountNotice(formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleUpdateProfile = async (displayName: string, photoUrl: string) => {
    const cleanName = displayName.trim().slice(0, 120) || "Użytkownik";
    setProfileName(cleanName);
    setProfilePhotoUrl(photoUrl);

    if (auth.currentUser) {
      await updateAuthProfileDetails({
        displayName: cleanName,
        photoURL: photoUrl || null,
      });
      setUser({ ...auth.currentUser } as User);
      if (canCloudSync && user) {
        await saveCloudUserProfileFields(user.uid, {
          displayName: cleanName,
          photoUrl,
        });
      }
    }
  };

  const handleChangeEmail = async (newEmail: string, currentPassword?: string) => {
    await requestAccountEmailChange(newEmail, currentPassword);
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    try {
      await signOutFirebase();
      setAccountNotice("");
    } finally {
      setAuthBusy(false);
    }
  };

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

  const formatMessageTokens = (meta?: ChatMessage["meta"]): string => {
    if (!meta) return "";
    const { tokens, inputTokens, outputTokens } = meta;
    if (typeof tokens !== "number" || !Number.isFinite(tokens)) {
      return "Brak danych o tokenach od dostawcy";
    }
    if (
      typeof inputTokens === "number" &&
      Number.isFinite(inputTokens) &&
      typeof outputTokens === "number" &&
      Number.isFinite(outputTokens)
    ) {
      return `${tokens.toLocaleString("pl-PL")} tok (${inputTokens.toLocaleString("pl-PL")} wej. / ${outputTokens.toLocaleString("pl-PL")} wyj.)`;
    }
    return `${tokens.toLocaleString("pl-PL")} tok`;
  };

  const composerElement = (
    <div className="composer-wrap">
      <CascadePopover
        open={modelMenuOpen && !isBusy}
        disabled={isBusy}
        models={models}
        keys={keys}
        currentModelId={currentModel?.id ?? null}
        switchMode={switchMode}
        onChangeSwitchMode={(nextMode) => {
          if (isBusy) return;
          setSwitchMode(nextMode);
          scheduleCloudPrefSync({ switchMode: nextMode });
        }}
        onSelectModel={handleSelectModel}
        onClose={() => setModelMenuOpen(false)}
        onUnlock={handleUnlockModel}
        onOpenKeys={() => {
          setModelMenuOpen(false);
          openAccountSettings("keys");
        }}
      />

      {systemPromptOpen && (
        <div className="system-popover">
          <div className="system-popover-head">
            <strong>Instrukcja systemowa i szablony</strong>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setSystemPromptOpen(false)}
              aria-label="Zamknij instrukcję systemową"
            >
              <X size={15} />
            </button>
          </div>

          <div className="preset-chips-row" role="list" aria-label="Biblioteka instrukcji">
            {allPresets.map((preset) => (
              <div key={preset.id} className="preset-chip" role="listitem">
                <button
                  type="button"
                  className={`preset-chip-btn ${
                    systemPrompt.trim() === preset.prompt.trim() ? "is-active" : ""
                  }`}
                  onClick={() => handleApplyPreset(preset)}
                  title={preset.prompt}
                >
                  {preset.title}
                </button>
                {!preset.isBuiltIn && (
                  <button
                    type="button"
                    className="preset-chip-del"
                    onClick={() => handleDeletePreset(preset.id)}
                    aria-label={`Usuń szablon ${preset.title}`}
                    title="Usuń szablon"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            ))}
          </div>

          <textarea
            rows={3}
            value={systemPrompt}
            onChange={(e) => {
              setSystemPrompt(e.target.value);
              saveSystemPrompt(e.target.value);
              scheduleCloudPrefSync({ systemPrompt: e.target.value });
            }}
            placeholder="Np. Odpowiadaj zwięźle po polsku..."
          />

          <div className="preset-save-row">
            <input
              type="text"
              value={presetTitleDraft}
              onChange={(e) => setPresetTitleDraft(e.target.value)}
              placeholder="Nazwa nowego szablonu..."
              aria-label="Nazwa szablonu instrukcji"
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={!presetTitleDraft.trim() || !systemPrompt.trim()}
              onClick={handleSavePreset}
            >
              Zapisz szablon
            </button>
          </div>
        </div>
      )}

      {compareMode && (
        <div className="compare-bar">
          <div className="compare-bar-head">
            <span>Porównanie równoległe (wybierz 2–3 modele):</span>
            <span className="font-mono tabular-nums compare-count">
              {compareModelIds.length}/3
            </span>
          </div>
          {readyModels.length < 2 ? (
            <div className="compare-empty-hint">
              Dodaj klucze API dla co najmniej dwóch modeli, aby porównywać odpowiedzi.
            </div>
          ) : (
            <div className="compare-models-list">
              {readyModels.map((m) => {
                const selected = compareModelIds.includes(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={isBusy}
                    className={`compare-model-btn ${selected ? "is-selected" : ""}`}
                    onClick={() => handleToggleCompareModel(m.id)}
                  >
                    {selected && <Check size={12} />}
                    <span>{m.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <form
        className={`composer-box ${isDraggingOver ? "is-dragover" : ""}`}
        onSubmit={handleSubmit}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingOver(true);
        }}
        onDragLeave={() => setIsDraggingOver(false)}
        onDrop={handleDrop}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          accept="image/png,image/jpeg,image/webp,image/gif,.txt,.md,.markdown,.ts,.tsx,.js,.jsx,.py,.json,.csv,.html,.css,.sql,.yml,.yaml,.xml,.log"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              void handleFilesAdded(e.target.files);
              e.target.value = "";
            }
          }}
        />

        {pendingAttachments.length > 0 && (
          <div className="attachment-strip">
            {pendingAttachments.map((att) => (
              <div key={att.id} className="attachment-chip">
                {att.kind === "image" && att.dataUrl ? (
                  <img src={att.dataUrl} alt={att.name} className="attachment-thumb" />
                ) : (
                  <FileText size={14} className="attachment-icon" />
                )}
                <div className="attachment-chip-info">
                  <span className="attachment-chip-name" title={att.name}>
                    {att.name}
                  </span>
                  <span className="attachment-chip-size font-mono">
                    {formatBytes(att.size)}
                  </span>
                </div>
                <button
                  type="button"
                  className="attachment-remove"
                  onClick={() =>
                    setPendingAttachments((prev) => prev.filter((a) => a.id !== att.id))
                  }
                  aria-label={`Usuń załącznik ${att.name}`}
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}

        {selectedGithubRepo && (
          <div className="flex items-center justify-between px-3 py-1.5 bg-white/5 border-b border-[var(--border)] text-xs font-mono text-[var(--text-muted)]">
            <div className="flex items-center gap-2 truncate">
              <Github size={13} className="shrink-0 text-[var(--text)]" />
              <span>Aktywne repo:</span>
              <button
                type="button"
                onClick={() => setGithubModalOpen(true)}
                className="font-medium text-[var(--text)] hover:underline truncate"
                title="Kliknij, aby zmienić lub zarządzać plikami w tym repozytorium"
              >
                {selectedGithubRepo}
              </button>
              {repoFilesList.length > 0 && (
                <span className="text-[10px] bg-white/5 px-1.5 py-0.5 rounded text-[var(--text-muted)]">
                  {repoFilesList.length} plików
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {repoFilesList.length > 0 && (
                <button
                  type="button"
                  onClick={() => setRepoFilesPickerOpen((v) => !v)}
                  className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/15 text-[var(--text)] text-[11px] font-medium transition"
                  title="Wybierz plik z repozytorium, aby załączyć jego zawartość do czatu"
                >
                  {loadingRepoFile ? "Wczytywanie..." : "Załącz plik z repo"}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSelectedGithubRepo("");
                  localStorage.removeItem("kaskada_active_github_repo");
                  setRepoFilesList([]);
                }}
                className="text-[var(--text-muted)] hover:text-white p-1 rounded hover:bg-white/10 transition"
                title="Odłącz repozytorium od czatu"
              >
                <X size={12} />
              </button>
            </div>
          </div>
        )}

        {repoFilesPickerOpen && repoFilesList.length > 0 && (
          <div className="p-2 border-b border-[var(--border)] bg-[var(--bg-elevated)] max-h-52 flex flex-col gap-1.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-[var(--text-muted)]" />
              <input
                type="text"
                placeholder="Szukaj pliku w repozytorium (np. App.tsx, package.json)..."
                value={repoFilesFilter}
                onChange={(e) => setRepoFilesFilter(e.target.value)}
                className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded-lg pl-8 pr-2.5 py-1 text-xs text-[var(--text)] focus:outline-none focus:border-[var(--accent)] font-mono"
              />
            </div>
            <div className="overflow-y-auto max-h-36 space-y-0.5 custom-scrollbar">
              {repoFilesList
                .filter((f) => f.toLowerCase().includes(repoFilesFilter.toLowerCase()))
                .slice(0, 40)
                .map((file) => (
                  <button
                    key={file}
                    type="button"
                    onClick={async () => {
                      const token = getStoredGitHubToken();
                      if (!token || !selectedGithubRepo) return;
                      const parts = selectedGithubRepo.split("/");
                      if (parts.length !== 2) return;
                      setLoadingRepoFile(true);
                      try {
                        const res = await getFileContent(token, parts[0], parts[1], file);
                        const ext = file.split(".").pop() || "txt";
                        const attachment: ChatAttachment = {
                          id: makeId(),
                          name: file.split("/").pop() || file,
                          mimeType: `text/${ext}`,
                          kind: "text",
                          size: res.content.length,
                          textContent: res.content,
                        };
                        setPendingAttachments((prev) => [...prev, attachment]);
                        setRepoFilesPickerOpen(false);
                        setRepoFilesFilter("");
                      } catch {
                        // ignore
                      } finally {
                        setLoadingRepoFile(false);
                      }
                    }}
                    className="w-full text-left px-2.5 py-1 rounded hover:bg-white/5 text-xs font-mono text-[var(--text-muted)] hover:text-[var(--text)] truncate transition flex items-center gap-1.5"
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0 text-sky-400" />
                    <span className="truncate">{file}</span>
                  </button>
                ))}
            </div>
          </div>
        )}

        <textarea
          ref={textareaRef}
          rows={1}
          value={prompt}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onChange={(e) => {
            setPrompt(e.target.value);
            e.target.style.height = "auto";
            e.target.style.height = `${Math.min(180, e.target.scrollHeight)}px`;
          }}
          placeholder={
            compareMode
              ? "Napisz prompt do równoległego porównania modeli..."
              : currentModel
                ? `Napisz do ${currentModel.name}...`
                : "Dodaj klucz API, aby rozpocząć rozmowę..."
          }
        />

        <div className="composer-toolbar">
          <div className="composer-left">
            <button
              type="button"
              className={`tool-btn ${systemPromptOpen || systemPrompt.trim() ? "is-lit" : ""}`}
              onClick={() => {
                setModelMenuOpen(false);
                setSystemPromptOpen((v) => !v);
              }}
            >
              <SlidersHorizontal size={13} />
              <span>Instrukcja</span>
            </button>

            <button
              type="button"
              className={`tool-btn ${pendingAttachments.length > 0 ? "is-lit" : ""}`}
              onClick={() => fileInputRef.current?.click()}
              title="Załącz obraz lub plik tekstowy/kod"
            >
              <Paperclip size={13} />
              <span>Załącz</span>
            </button>

            <button
              type="button"
              className={`tool-btn ${selectedGithubRepo ? "is-lit" : ""}`}
              onClick={() => setGithubModalOpen(true)}
              title={
                selectedGithubRepo
                  ? `Aktywne repozytorium GitHub: ${selectedGithubRepo}. Kliknij, aby zmienić.`
                  : "Menedżer GitHub: wybierz repozytorium do edycji lub twórz PR-y"
              }
            >
              <Github size={13} />
              <span>{selectedGithubRepo ? selectedGithubRepo.split("/").pop() : "GitHub"}</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              className={`tool-btn ${compareMode ? "is-lit" : ""}`}
              onClick={() => {
                if (!isBusy) setCompareMode((v) => !v);
              }}
              title={
                isBusy
                  ? "Poczekaj na zakończenie odpowiedzi"
                  : "Porównaj odpowiedzi 2–3 modeli obok siebie"
              }
            >
              <Columns2 size={13} />
              <span>Porównaj</span>
            </button>
          </div>

          <div className="composer-right">
            {!compareMode && (
              <>
                <div className="family-switcher" role="group" aria-label="Szybki wybór rodziny modeli">
                  {QUICK_FAMILIES.map((fam) => {
                    const isSelectedFamily = currentModel?.family === fam;
                    const hasReadyInFamily = models.some(
                      (m) => m.family === fam && isModelReady(m, keys)
                    );
                    return (
                      <button
                        key={fam}
                        type="button"
                        disabled={isBusy}
                        className={`family-switch-btn ${isSelectedFamily ? "is-active" : ""} ${
                          !hasReadyInFamily ? "is-unconfigured" : ""
                        }`}
                        onClick={() => handleQuickFamilySwitch(fam)}
                        title={
                          isBusy
                            ? "Poczekaj na zakończenie odpowiedzi"
                            : hasReadyInFamily
                              ? `Przełącz na ${fam}`
                              : `Dodaj klucz API dla ${fam}`
                        }
                      >
                        {fam}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  disabled={isBusy}
                  className={`model-picker-btn ${modelMenuOpen ? "is-open" : ""}`}
                  onClick={() => {
                    if (isBusy) return;
                    setSystemPromptOpen(false);
                    setModelMenuOpen((v) => !v);
                  }}
                  title={isBusy ? "Poczekaj na zakończenie odpowiedzi" : undefined}
                >
                  <span className="model-picker-name">
                    {currentModel ? currentModel.name : "Wybierz model"}
                  </span>
                  <ChevronDown size={14} />
                </button>
              </>
            )}

            {isBusy ? (
              <button
                type="button"
                className="send-btn is-stop"
                onClick={() => abortRef.current?.abort()}
                title="Zatrzymaj"
                aria-label="Zatrzymaj generowanie"
              >
                <Square size={13} fill="currentColor" />
              </button>
            ) : (
              <button
                type="submit"
                className="send-btn"
                disabled={!prompt.trim() && pendingAttachments.length === 0}
                title="Wyślij"
                aria-label="Wyślij wiadomość"
              >
                <ArrowUp size={16} />
              </button>
            )}
          </div>
        </div>
      </form>

      <div className="ai-disclaimer">AI może się mylić. Sprawdzaj ważne informacje.</div>
    </div>
  );

  return (
    <div
      className={[
        "studio-shell",
        sidebarOpen ? "sidebar-open" : "sidebar-closed",
        activeArtifact ? "has-artifact" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {sidebarOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Lewa nawigacja */}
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

      {/* Obszar roboczy */}
      <main className="workspace">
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

        {activeThread !== null &&
        loadingThreadMessagesId !== null &&
        loadingThreadMessagesId === activeThreadId &&
        messages.length === 0 ? (
          <div className="welcome-stage">
            <div className="threads-empty">Wczytywanie rozmowy...</div>
          </div>
        ) : messages.length === 0 ? (
          <div className="welcome-stage">
            <div className="welcome-content">
              <div className="welcome-header">
                <h1>Jeden czat, wybrane przez Ciebie AI</h1>
                <p>
                  Podłącz własne klucze API i przełączaj się między GPT, Claude oraz Gemini w
                  trakcie jednej rozmowy lub porównuj je równolegle.
                </p>
              </div>

              <div className="provider-grid" role="group" aria-label="Wybór dostawcy">
                {PROVIDER_CARDS.map((card) => {
                  const readyModel = models.find(
                    (m) => m.family === card.family && isModelReady(m, keys)
                  );
                  const isActive = currentModel?.family === card.family;
                  return (
                    <button
                      key={card.family}
                      type="button"
                      disabled={isBusy}
                      className={`provider-card ${isActive ? "is-active" : ""}`}
                      onClick={() => handleQuickFamilySwitch(card.family)}
                    >
                      <div className="provider-card-top">
                        <span className="provider-card-name">{card.family}</span>
                        <span
                          className={`provider-card-state ${
                            isActive
                              ? "is-active"
                              : readyModel
                                ? "is-ready"
                                : "is-missing"
                          }`}
                        >
                          {isActive ? "Aktywny" : readyModel ? "Gotowy" : "Brak klucza"}
                        </span>
                      </div>
                      <div className="provider-card-sub">
                        {card.providerName} · {card.modelsHint}
                      </div>
                    </button>
                  );
                })}
              </div>

              {composerElement}

              <div className="starter-row">
                {STARTER_PROMPTS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className="starter-btn"
                    onClick={() => void sendText(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="chat-scroll" ref={chatScrollRef}>
              <div className={`chat-column ${compareMode ? "is-wide" : ""}`}>
                {messages.map((msg) => {
                  if (msg.kind === "system-switch") {
                    return (
                      <div key={msg.id} className="switch-notice">
                        <span>{msg.content}</span>
                      </div>
                    );
                  }
                  if (msg.kind === "system-error") {
                    return (
                      <div key={msg.id} className="error-banner">
                        {msg.content}
                      </div>
                    );
                  }
                  if (msg.kind === "user") {
                    const isEditing = editingMsgId === msg.id;
                    return (
                      <div key={msg.id} className="msg-user-row">
                        <div className="msg-user-wrap">
                          <div className="msg-user-card">
                            {msg.attachments && msg.attachments.length > 0 && (
                              <div className="msg-attachments">
                                {msg.attachments.map((att) => (
                                  <div key={att.id} className="msg-attachment-item">
                                    {att.kind === "image" && att.dataUrl ? (
                                      <img
                                        src={att.dataUrl}
                                        alt={att.name}
                                        className="msg-attachment-img"
                                      />
                                    ) : (
                                      <span className="msg-attachment-badge">
                                        <FileText size={12} />
                                        <span>{att.name}</span>
                                      </span>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}

                            {isEditing ? (
                              <div className="msg-edit-box">
                                <textarea
                                  rows={3}
                                  value={editingDraft}
                                  onChange={(e) => setEditingDraft(e.target.value)}
                                  autoFocus
                                />
                                <div className="msg-edit-actions">
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={() => setEditingMsgId(null)}
                                  >
                                    Anuluj
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-primary"
                                    disabled={!editingDraft.trim()}
                                    onClick={() => void handleSaveEditedPrompt(msg.id)}
                                  >
                                    Zapisz i wyślij
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <MarkdownContent
                                content={msg.content}
                                onOpenGithubModal={() => setGithubModalOpen(true)}
                              />
                            )}
                          </div>

                          {!isEditing && !isBusy && (
                            <button
                              type="button"
                              className="msg-user-edit-btn"
                              onClick={() => {
                                setEditingMsgId(msg.id);
                                setEditingDraft(msg.content);
                              }}
                              title="Edytuj i wyślij ponownie"
                            >
                              <Pencil size={11} />
                              <span>Edytuj</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  }

                  if (msg.kind === "assistant-compare" && msg.comparisons) {
                    return (
                      <div key={msg.id} className="compare-grid">
                        {msg.comparisons.map((entry) => {
                          const tone = getProviderTone(entry.provider);
                          const isPreferred = msg.selectedCompareId === entry.id;
                          const costLabel = formatMessageCostLabel(
                            entry.meta,
                            models,
                            entry.modelId
                          );
                          const entryElapsed =
                            entry.streaming && entry.startedAt
                              ? formatDuration(Math.max(100, nowTick - entry.startedAt))
                              : "";
                          return (
                            <div
                              key={entry.id}
                              className={`compare-col ${isPreferred ? "is-preferred" : ""}`}
                            >
                              <div className="compare-col-head">
                                <div className="compare-col-model">
                                  <span className={`msg-avatar sm ${tone}`}>
                                    <ProviderLogo provider={entry.provider} size={13} />
                                  </span>
                                  <strong>{entry.modelName}</strong>
                                </div>
                                <button
                                  type="button"
                                  className={`compare-pick-btn ${isPreferred ? "is-picked" : ""}`}
                                  onClick={() => handleSelectCompareWinner(msg.id, entry.id)}
                                  disabled={Boolean(entry.error) || Boolean(entry.streaming)}
                                >
                                  {isPreferred ? (
                                    <>
                                      <Check size={12} />
                                      <span>Wybrana</span>
                                    </>
                                  ) : (
                                    <span>Wybierz</span>
                                  )}
                                </button>
                              </div>

                              <div
                                className={`compare-col-body msg-prose ${
                                  entry.streaming && entry.content ? "streaming-cursor" : ""
                                }`}
                              >
                                {entry.error ? (
                                  <div className="error-banner">{entry.error}</div>
                                ) : entry.streaming && !entry.content ? (
                                  <div className="msg-waiting-line font-mono tabular-nums">
                                    <span>Oczekiwanie na {entry.modelName}</span>
                                    {entryElapsed && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span>{entryElapsed}</span>
                                      </>
                                    )}
                                  </div>
                                ) : (
                                  <MarkdownContent
                                    content={entry.content}
                                    onOpenArtifact={(art) => setActiveArtifact(art)}
                                    onOpenGithubModal={() => setGithubModalOpen(true)}
                                  />
                                )}
                              </div>

                              {entry.streaming && entry.content && (
                                <div className="compare-col-foot">
                                  <div className="msg-meta font-mono tabular-nums">
                                    <span>Generowanie ({entry.modelName})</span>
                                    {entryElapsed && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span>{entryElapsed}</span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              )}

                               {entry.meta && (() => {
                                 const durationLabel = formatDuration(entry.meta.ms);
                                 return (
                                   <div className="compare-col-foot">
                                     <div className="msg-meta font-mono tabular-nums">
                                       <span>{formatMessageTokens(entry.meta)}</span>
                                       {costLabel && (
                                         <>
                                           <span aria-hidden="true">·</span>
                                           <span>{costLabel}</span>
                                         </>
                                       )}
                                       {durationLabel && (
                                         <>
                                           <span aria-hidden="true">·</span>
                                           <span>{durationLabel}</span>
                                         </>
                                       )}
                                     </div>
                                  <button
                                    type="button"
                                    className="msg-copy-btn"
                                    onClick={() =>
                                      void handleCopyMessage(entry.id, entry.content)
                                    }
                                  >
                                    {copiedMsgId === entry.id ? (
                                      <Check size={12} />
                                    ) : (
                                      <Copy size={12} />
                                    )}
                                    <span>
                                      {copiedMsgId === entry.id ? "Skopiowano" : "Kopiuj"}
                                    </span>
                                  </button>
                                   </div>
                                 );
                               })()}
                             </div>
                           );
                        })}
                      </div>
                    );
                  }

                  const activeProvider =
                    msg.meta?.provider ?? msg.streamingProvider ?? currentModel?.provider;
                  const tone = getProviderTone(activeProvider);
                  const costLabel = formatMessageCostLabel(msg.meta, models);
                  const retryMenuOpen = retryMenuMsgId === msg.id;
                  const activeWaitModelName =
                    msg.streamingModelName || currentModel?.name || "model AI";
                  const waitElapsed =
                    msg.streaming && msg.streamingStartedAt
                      ? formatDuration(Math.max(100, nowTick - msg.streamingStartedAt))
                      : "";

                  return (
                    <div key={msg.id} className="msg-assistant-row">
                      <div className={`msg-avatar ${tone}`}>
                        <ProviderLogo provider={activeProvider} size={16} />
                      </div>
                      <div className="msg-assistant-body">
                        {msg.streaming && !msg.content ? (
                          <div className="msg-waiting-line font-mono tabular-nums">
                            <span>Oczekiwanie na {activeWaitModelName}</span>
                            {waitElapsed && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{waitElapsed}</span>
                              </>
                            )}
                          </div>
                        ) : (
                          <div
                            className={`msg-prose ${
                              msg.streaming && msg.content ? "streaming-cursor" : ""
                            }`}
                          >
                            <MarkdownContent
                              content={msg.content}
                              onOpenArtifact={(art) => setActiveArtifact(art)}
                              onOpenGithubModal={() => setGithubModalOpen(true)}
                            />
                          </div>
                        )}

                        {msg.streaming && msg.content && (
                          <div className="msg-assistant-foot">
                            <div className="msg-meta font-mono tabular-nums">
                              <span>Generowanie: {activeWaitModelName}</span>
                              {waitElapsed && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{waitElapsed}</span>
                                </>
                              )}
                            </div>
                          </div>
                        )}

                        {msg.meta && (() => {
                          const durationLabel = formatDuration(msg.meta.ms);
                          return (
                            <div className="msg-assistant-foot">
                              <div className="msg-meta font-mono tabular-nums">
                                <span>{msg.meta.modelName}</span>
                                <span aria-hidden="true">·</span>
                                <span>{formatMessageTokens(msg.meta)}</span>
                                {costLabel && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{costLabel}</span>
                                  </>
                                )}
                                {durationLabel && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{durationLabel}</span>
                                  </>
                                )}
                              </div>

                            <div className="msg-actions-right">
                              {!isBusy && readyModels.length > 0 && (
                                <div className="retry-wrap">
                                  <button
                                    type="button"
                                    className="msg-copy-btn"
                                    onClick={() =>
                                      setRetryMenuMsgId((cur) =>
                                        cur === msg.id ? null : msg.id
                                      )
                                    }
                                  >
                                    <RefreshCw size={12} />
                                    <span>Ponów innym modelem</span>
                                  </button>

                                  {retryMenuOpen && (
                                    <div className="retry-popover" role="menu">
                                      <div className="retry-popover-title">
                                        Wybierz model do ponowienia:
                                      </div>
                                      <div className="retry-popover-list">
                                        {readyModels.map((m) => (
                                          <button
                                            key={m.id}
                                            type="button"
                                            className="retry-model-option"
                                            onClick={() => void handleRetryWithModel(msg.id, m)}
                                          >
                                            <span>{m.name}</span>
                                            <span className="retry-provider">
                                              {m.family === "Inne"
                                                ? m.provider.toUpperCase()
                                                : m.family}
                                            </span>
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}

                              <button
                                type="button"
                                className="msg-copy-btn"
                                onClick={() => void handleCopyMessage(msg.id, msg.content)}
                              >
                                {copiedMsgId === msg.id ? (
                                  <Check size={12} />
                                ) : (
                                  <Copy size={12} />
                                )}
                                <span>
                                  {copiedMsgId === msg.id ? "Skopiowano" : "Kopiuj"}
                                </span>
                              </button>
                            </div>
                          </div>
                          );
                        })()}
                      </div>
                    </div>
                  );
                })}
                <div ref={chatEndRef} />
              </div>
            </div>
            <div className="bottom-dock">{composerElement}</div>
          </>
        )}
      </main>

      {/* Panel podglądu kodu */}
      <ArtifactsPanel artifact={activeArtifact} onClose={() => setActiveArtifact(null)} />

      <AccountSettingsModal
        open={accountSettingsOpen}
        initialSection={accountSettingsSection}
        initialKeys={keys}
        user={user}
        authReady={authReady}
        authBusy={authBusy}
        accountNotice={accountNotice}
        profileName={profileName}
        profilePhotoUrl={profilePhotoUrl}
        theme={theme}
        onChangeTheme={(nextTheme) => {
          setTheme(nextTheme);
          scheduleCloudPrefSync({ theme: nextTheme });
        }}
        onSignInGoogle={handleGoogleSignIn}
        onSignInGithub={handleGithubSignIn}
        onSignInEmail={handleEmailSignIn}
        onRegisterEmail={handleEmailRegister}
        onResetPassword={handleResetPassword}
        onResendVerification={handleResendVerification}
        onRefreshAuth={handleRefreshAuth}
        onUpdateProfile={handleUpdateProfile}
        onChangeEmail={handleChangeEmail}
        onSignOut={handleSignOut}
        onClose={() => setAccountSettingsOpen(false)}
        onSaveKeys={handleSaveKeys}
        onDetectOllama={handleDetectOllama}
      />

      <GitHubManagerModal
        isOpen={githubModalOpen}
        onClose={() => setGithubModalOpen(false)}
        activeRepo={selectedGithubRepo}
        onSelectActiveRepo={(repo) => {
          setSelectedGithubRepo(repo);
          localStorage.setItem("kaskada_active_github_repo", repo);
        }}
        onSendFileToChat={(repo, filePath, fileContent) => {
          setSelectedGithubRepo(repo);
          localStorage.setItem("kaskada_active_github_repo", repo);
          setPrompt((prev) =>
            prev
              ? `${prev}\n\nEdytuj plik \`${filePath}\` w repozytorium ${repo}: `
              : `Edytuj plik \`${filePath}\` w repozytorium ${repo}: `
          );
          if (fileContent) {
            const ext = filePath.split(".").pop() || "txt";
            const attachment: ChatAttachment = {
              id: makeId(),
              name: filePath.split("/").pop() || filePath,
              mimeType: `text/${ext}`,
              kind: "text",
              size: fileContent.length,
              textContent: fileContent,
            };
            setPendingAttachments((prev) => [...prev, attachment]);
          }
          setGithubModalOpen(false);
          textareaRef.current?.focus();
        }}
      />
    </div>
  );
}

export default App;
