import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import { type AccountSettingsSection } from "../components/AccountSettingsModal";
import { type AvailableModel } from "../components/CascadePopover";
import { QUICK_FAMILIES } from "../data/models";
import { hasKeyForProvider, isModelReady, resolveActiveModel } from "../services/cascade";
import {
  deleteCloudPreset,
  sanitizeFirestoreId,
  saveCloudApiKeys,
  saveCloudPreset,
} from "../services/firebaseSync";
import {
  checkServerCapabilities,
  fetchAvailableModels,
  fetchOllamaLocalModels,
  probeProviderAvailability,
} from "../services/providers";
import type {
  ApiKeys,
  ArtifactItem,
  ChatAttachment,
  ChatThread,
  ModelConfig,
  ModelFamily,
  SwitchMode,
  SystemPromptPreset,
  ThreadGroup,
} from "../types";
import { parseUploadedFiles } from "../utils/attachments";
import { makeId } from "../utils/chat";
import { computeThreadCostSummary } from "../utils/cost";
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
} from "../utils/storage";
import { loadUsage, type UsageLedger } from "../utils/usage";
import { useAccountActions } from "./useAccountActions";
import { useChatExecution } from "./useChatExecution";
import { useCloudSync } from "./useCloudSync";
import { useGitHubRepo } from "./useGitHubRepo";
import { useThreadManager } from "./useThreadManager";

export interface ToastItem {
  id: string;
  message: string;
  tone: "info" | "success" | "warn";
}

export type AppController = ReturnType<typeof useAppController>;

export function useAppController() {
  const [theme, setTheme] = useState<"dark" | "light">(
    () => (localStorage.getItem("cascade_theme_v1") as "dark" | "light") || "dark"
  );
  const [viewMode, setViewMode] = useState<"home" | "chat">(() => {
    if (typeof window !== "undefined") {
      if (window.location.hash === "#home") return "home";
      if (window.location.hash === "#chat") return "chat";
    }
    return !hasAnyConfiguredProvider(loadKeys()) && loadThreads().length === 0 ? "home" : "chat";
  });
  const [toast, setToast] = useState<ToastItem | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth > 760 : true
  );

  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [systemPromptOpen, setSystemPromptOpen] = useState(false);
  const [presetTitleDraft, setPresetTitleDraft] = useState("");
  const [accountSettingsOpen, setAccountSettingsOpen] = useState(false);
  const [githubModalOpen, setGithubModalOpen] = useState(false);
  const github = useGitHubRepo();
  const { selectedGithubRepo, repoFilesList, setRepoFilesPickerOpen } = github;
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
  const [serverAvailable, setServerAvailable] = useState(false);
  const [serverGeminiReady, setServerGeminiReady] = useState(false);
  const [modelIssues, setModelIssues] = useState<Record<string, string>>({});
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
  const [loadingThreadMessagesId, setLoadingThreadMessagesId] = useState<string | null>(null);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const threadsRef = useRef<ChatThread[]>(threads);
  threadsRef.current = threads;

  const dismissToast = () => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  };

  const showToast = (message: string, tone: ToastItem["tone"] = "info") => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    const next: ToastItem = { id: makeId(), message, tone };
    setToast(next);
    toastTimerRef.current = window.setTimeout(() => {
      setToast((cur) => (cur?.id === next.id ? null : cur));
      toastTimerRef.current = null;
    }, 2800);
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const nextHash = viewMode === "home" ? "#home" : "#chat";
    if (window.location.hash !== nextHash) {
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}${nextHash}`
      );
    }
  }, [viewMode]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? null,
    [threads, activeThreadId]
  );
  const messages = activeThread?.messages ?? [];

  const [cooldownTick, setCooldownTick] = useState(0);
  useEffect(() => {
    const times = models.flatMap((m) =>
      m.exhausted && m.retryAt && m.retryAt > Date.now() ? [m.retryAt] : []
    );
    if (times.length === 0) return;
    const timer = window.setTimeout(
      () => setCooldownTick((n) => n + 1),
      Math.min(...times) - Date.now() + 50
    );
    return () => window.clearTimeout(timer);
  }, [models, cooldownTick]);

  const [capabilitiesLoaded, setCapabilitiesLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void checkServerCapabilities().then(({ serverAvailable: srv, geminiReady }) => {
      if (!cancelled) {
        setServerAvailable(srv);
        setServerGeminiReady(geminiReady);
        setCapabilitiesLoaded(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshProviderIssues = async (targetModels = models, srvAvailable = serverAvailable) => {
    const probed = await probeProviderAvailability(targetModels, srvAvailable);
    setModelIssues(probed);
  };

  useEffect(() => {
    if (!capabilitiesLoaded) return;
    let cancelled = false;
    void probeProviderAvailability(models, serverAvailable).then((probed) => {
      if (!cancelled) setModelIssues(probed);
    });
    return () => {
      cancelled = true;
    };
  }, [capabilitiesLoaded, serverAvailable, keys, modelMenuOpen, models.length]);

  const brokenModelIds = useMemo(() => new Set(Object.keys(modelIssues)), [modelIssues]);

  const readyModels = useMemo(
    () => models.filter((m) => isModelReady(m, keys, serverGeminiReady, brokenModelIds)),
    [models, keys, serverGeminiReady, brokenModelIds, cooldownTick]
  );

  const currentModel = useMemo(
    () => resolveActiveModel(models, keys, switchMode, selectedModelId, serverGeminiReady, brokenModelIds),
    [models, keys, switchMode, selectedModelId, serverGeminiReady, brokenModelIds, cooldownTick]
  );

  const allPresets = useMemo(
    () => [...BUILT_IN_PRESETS, ...customPresets],
    [customPresets]
  );

  const activeThreadCost = useMemo(
    () => computeThreadCostSummary(messages, models),
    [messages, models]
  );

  const configuredProvidersCount = useMemo(() => {
    let count = 0;
    if (keys.openai.trim().length > 4) count++;
    if (keys.anthropic.trim().length > 4) count++;
    if (keys.gemini.trim().length > 4 || serverGeminiReady) count++;
    if (keys.groq.trim().length > 4) count++;
    if (keys.openrouter.trim().length > 4) count++;
    if (keys.nvidia.trim().length > 4) count++;
    if (keys.mistral.trim().length > 4) count++;
    if (keys.ollamaEnabled) count++;
    return count;
  }, [keys, serverGeminiReady]);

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

  const cloudSync = useCloudSync({
    theme,
    setTheme,
    switchMode,
    setSwitchMode,
    selectedModelId,
    setSelectedModelId,
    systemPrompt,
    setSystemPrompt,
    keys,
    setKeys,
    setGroups,
    setCustomPresets,
    threads,
    setThreads,
    threadsRef,
    setActiveThreadId,
    setLoadingThreadMessagesId,
    setAttachmentNotice,
  });

  const [isBusy, setIsBusy] = useState(false);

  const threadManager = useThreadManager({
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
    user: cloudSync.user,
    canCloudSync: cloudSync.canCloudSync,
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
    syncThreadAfterTurn: cloudSync.syncThreadAfterTurn,
  });

  const openAccountSettings = (section: AccountSettingsSection = "account") => {
    setAccountSettingsSection(section);
    setAccountSettingsOpen(true);
  };

  const handleModelIssue = (modelId: string, reason: string | null) => {
    setModelIssues((prev) => {
      if (reason === null) {
        if (!(modelId in prev)) return prev;
        const next = { ...prev };
        delete next[modelId];
        return next;
      }
      if (prev[modelId] === reason) return prev;
      return { ...prev, [modelId]: reason };
    });
  };

  const chatExecution = useChatExecution({
    isBusy,
    setIsBusy,
    keys,
    serverGeminiReady,
    brokenModelIds,
    onModelIssue: handleModelIssue,
    models,
    setModels,
    switchMode,
    setSwitchMode,
    selectedModelId,
    setSelectedModelId,
    systemPrompt,
    readyModels,
    currentModel,
    activeThread,
    activeThreadId,
    selectedGroupFilter: threadManager.selectedGroupFilter,
    setThreads,
    setActiveThreadId,
    setActiveArtifact,
    compareMode,
    compareModelIds,
    setCompareModelIds,
    pendingAttachments,
    setPendingAttachments,
    setAttachmentNotice,
    prompt,
    setPrompt,
    setModelMenuOpen,
    setRetryMenuMsgId,
    editingDraft,
    setEditingMsgId,
    setEditingDraft,
    selectedGithubRepo,
    repoFilesList,
    githubAutoApprove: github.githubAutoApprove,
    refreshRepoTree: github.refreshRepoTree,
    setGithubActionState: github.setGithubActionState,
    textareaRef,
    setUsage,
    openAccountSettings,
    scheduleCloudPrefSync: cloudSync.scheduleCloudPrefSync,
    updateThreadMessages: threadManager.updateThreadMessages,
    syncThreadAfterTurn: cloudSync.syncThreadAfterTurn,
    handleSelectThread: threadManager.handleSelectThread,
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("cascade_theme_v1", theme);
  }, [theme]);

  useEffect(() => {
    saveModels(models);
  }, [models]);

  useEffect(() => {
    if (!chatExecution.isBusy) {
      saveThreads(threads);
      return;
    }
    const timer = window.setTimeout(() => {
      saveThreads(threads);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [threads, chatExecution.isBusy]);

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

  // Globalne skróty klawiszowe: Escape, Ctrl/Cmd+K (szukaj rozmów), Ctrl/Cmd+Shift+O (nowy czat), / (pole wiadomości)
  useEffect(() => {
    const onGlobalKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        if (accountSettingsOpen) {
          setAccountSettingsOpen(false);
          return;
        }
        if (githubModalOpen) {
          setGithubModalOpen(false);
          return;
        }
        if (activeArtifact) {
          setActiveArtifact(null);
          return;
        }
        if (editingMsgId) {
          setEditingMsgId(null);
          return;
        }
        if (retryMenuMsgId) {
          setRetryMenuMsgId(null);
          return;
        }
        if (modelMenuOpen || systemPromptOpen || github.repoFilesPickerOpen) {
          setModelMenuOpen(false);
          setSystemPromptOpen(false);
          setRepoFilesPickerOpen(false);
        }
        return;
      }

      // "/" — szybkie przejście do pola wiadomości (poza polami tekstowymi i oknami dialogowymi).
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !accountSettingsOpen && !githubModalOpen) {
        const el = e.target as HTMLElement | null;
        const tag = el?.tagName;
        if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT" && !el?.isContentEditable && textareaRef.current) {
          e.preventDefault();
          textareaRef.current.focus();
          return;
        }
      }

      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (!e.shiftKey && lower === "k") {
          e.preventDefault();
          setViewMode("chat");
          setSidebarOpen(true);
          window.setTimeout(() => {
            threadManager.searchInputRef.current?.focus();
            threadManager.searchInputRef.current?.select();
          }, 40);
          return;
        }
        if (e.shiftKey && lower === "o") {
          e.preventDefault();
          if (!isBusy) {
            threadManager.handleNewChat();
          }
        }
      }
    };

    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [
    isBusy,
    accountSettingsOpen,
    githubModalOpen,
    activeArtifact,
    editingMsgId,
    retryMenuMsgId,
    modelMenuOpen,
    systemPromptOpen,
    github.repoFilesPickerOpen,
    setRepoFilesPickerOpen,
    threadManager,
  ]);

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
    if (cloudSync.canCloudSync && cloudSync.user) {
      void saveCloudPreset(cloudSync.user.uid, preset, true);
    }
    showToast(`Zapisano szablon „${preset.title}”`, "success");
  };

  const handleDeletePreset = (presetId: string) => {
    setCustomPresets((prev) => prev.filter((p) => p.id !== presetId));
    if (cloudSync.canCloudSync && cloudSync.user) {
      void deleteCloudPreset(cloudSync.user.uid, presetId);
    }
    showToast("Usunięto szablon instrukcji", "info");
  };

  const handleApplyPreset = (preset: SystemPromptPreset) => {
    setSystemPrompt(preset.prompt);
    saveSystemPrompt(preset.prompt);
    cloudSync.scheduleCloudPrefSync({ systemPrompt: preset.prompt });
    showToast(`Zastosowano szablon „${preset.title}”`, "info");
  };

  const handleCopyMessage = async (msgId: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMsgId(msgId);
      setTimeout(() => setCopiedMsgId(null), 1500);
      showToast("Skopiowano odpowiedź do schowka", "success");
    } catch {
      showToast("Nie udało się skopiować do schowka", "warn");
    }
  };

  const handleSelectModel = (modelId: string) => {
    if (chatExecution.isBusy) return;
    setSelectedModelId(modelId);
    setSwitchMode("manual");
    setModelMenuOpen(false);
    cloudSync.scheduleCloudPrefSync({ selectedModelId: modelId, switchMode: "manual" });
  };

  const handleQuickFamilySwitch = (family: ModelFamily) => {
    if (chatExecution.isBusy) return;
    const readyInFamily = models.find(
      (m) => m.family === family && isModelReady(m, keys, serverGeminiReady, brokenModelIds)
    );
    if (readyInFamily) {
      setSelectedModelId(readyInFamily.id);
      setSwitchMode("manual");
      cloudSync.scheduleCloudPrefSync({
        selectedModelId: readyInFamily.id,
        switchMode: "manual",
      });
      return;
    }
    openAccountSettings("keys");
  };

  const handleUnlockModel = (modelId: string) => {
    setModels((prev) =>
      prev.map((m) => (m.id === modelId ? { ...m, exhausted: false, exhaustReason: "" } : m))
    );
  };

  const handleFetchModels = async (): Promise<AvailableModel[]> => {
    const providers = (Object.keys(keys) as Array<keyof ApiKeys>).filter(
      (p): p is Exclude<keyof ApiKeys, "ollamaEnabled"> =>
        p !== "ollamaEnabled" && hasKeyForProvider(p, keys, serverGeminiReady)
    );
    if (providers.length === 0) throw new Error("Najpierw dodaj klucz API.");
    const results = await Promise.allSettled(
      providers.map(async (provider) =>
        (await fetchAvailableModels(provider, keys[provider])).map((id) => ({
          provider,
          id,
        }))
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
    if (cloudSync.canCloudSync && cloudSync.user) {
      void saveCloudApiKeys(cloudSync.user.uid, newKeys);
    }
    if (hasAnyConfiguredProvider(newKeys) || serverGeminiReady) {
      const currentValid =
        selectedModelId &&
        models.some(
          (m) =>
            m.id === selectedModelId &&
            hasKeyForProvider(m.provider, newKeys, serverGeminiReady) &&
            !brokenModelIds.has(m.id)
        );
      if (!currentValid) {
        const firstReady = models.find(
          (m) =>
            hasKeyForProvider(m.provider, newKeys, serverGeminiReady) &&
            m.enabled &&
            !brokenModelIds.has(m.id)
        );
        if (firstReady) {
          setSelectedModelId(firstReady.id);
          cloudSync.scheduleCloudPrefSync({ selectedModelId: firstReady.id });
        }
      }
    }
    setAccountSettingsOpen(false);
    showToast("Zapisano konfigurację kluczy API", "success");
  };

  const handleDetectOllama = async () => {
    const installed = await fetchOllamaLocalModels();
    if (installed.length === 0) {
      throw new Error(
        "Ollama działa, ale nie ma jeszcze pobranych modeli (użyj np. ollama pull qwen3)."
      );
    }
    let updatedList: ModelConfig[] = [];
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
      updatedList = [...withoutOllama, ...detected];
      return updatedList;
    });
    void refreshProviderIssues(updatedList, serverAvailable);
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

  const accountActions = useAccountActions({
    user: cloudSync.user,
    canCloudSync: cloudSync.canCloudSync,
    abortRef: chatExecution.abortRef,
    setUser: cloudSync.setUser,
    setAuthBusy: cloudSync.setAuthBusy,
    setAccountNotice: cloudSync.setAccountNotice,
    setProfileName: cloudSync.setProfileName,
    setProfilePhotoUrl: cloudSync.setProfilePhotoUrl,
    hydrateUserFromCloud: cloudSync.hydrateUserFromCloud,
  });

  return {
    attachmentNotice,
    setAttachmentNotice,
    ...accountActions,
    ...github,
    theme,
    setTheme,
    viewMode,
    setViewMode,
    toast,
    showToast,
    dismissToast,
    sidebarOpen,
    setSidebarOpen,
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
    serverGeminiReady,
    modelIssues,
    brokenModelIds,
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
    loadingThreadMessagesId,
    chatEndRef,
    chatScrollRef,
    textareaRef,
    fileInputRef,
    activeThread,
    messages,
    readyModels,
    currentModel,
    allPresets,
    activeThreadCost,
    configuredProvidersCount,
    ...cloudSync,
    ...threadManager,
    ...chatExecution,
    openAccountSettings,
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
    handlePaste,
    handleDrop,
  };
}
