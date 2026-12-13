import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  ArrowUp,
  ChevronDown,
  KeyRound,
  Moon,
  PanelLeft,
  Plus,
  ScrollText,
  SlidersHorizontal,
  Square,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { ArtifactsPanel } from "./components/ArtifactsPanel";
import { CascadePopover } from "./components/CascadePopover";
import { KeysModal } from "./components/KeysModal";
import { extractLatestArtifact, MarkdownContent } from "./components/MarkdownContent";
import {
  hasKeyForProvider,
  isModelReady,
  resolveActiveModel,
  runCascade,
} from "./services/cascade";
import { fetchOllamaLocalModels, fetchOpenRouterFreeModels } from "./services/providers";
import type {
  ApiHistoryItem,
  ApiKeys,
  ArtifactItem,
  ChatMessage,
  ChatThread,
  LogEntry,
  ModelConfig,
  ModelFamily,
  SwitchMode,
} from "./types";
import {
  createDemoModels,
  hasAnyConfiguredProvider,
  loadDemoMode,
  loadKeys,
  loadRealModels,
  loadSelectedModelId,
  loadSwitchMode,
  loadSystemPrompt,
  loadThreads,
  saveDemoMode,
  saveKeys,
  saveRealModels,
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

function getGreeting(): string {
  const h = new Date().getHours();
  if (h < 5) return "Dobrej nocy";
  if (h < 18) return "Dzień dobry";
  return "Dobry wieczór";
}

function BrandSpark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2L14.2 8.4L20.6 6.2L16.3 11.4L22 14.5L15.4 15.2L17.4 21.5L12 17L6.6 21.5L8.6 15.2L2 14.5L7.7 11.4L3.4 6.2L9.8 8.4L12 2Z"
        fill="var(--accent)"
      />
    </svg>
  );
}

const STARTER_PROMPTS = [
  "Stwórz interaktywny przycisk w HTML",
  "Porównaj działanie async/await i Promises w TypeScript",
  "Napisz plan nauki programowania na 4 tygodnie",
];

const QUICK_FAMILIES: ModelFamily[] = ["GPT", "Claude", "Gemini"];

export function App() {
  const [theme, setTheme] = useState<"dark" | "light">(
    () => (localStorage.getItem("cascade_theme_v1") as "dark" | "light") || "dark"
  );
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [cascadeOpen, setCascadeOpen] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const [systemPromptOpen, setSystemPromptOpen] = useState(false);
  const [keysModalOpen, setKeysModalOpen] = useState(false);

  const [keys, setKeys] = useState<ApiKeys>(() => loadKeys());
  const [demoMode, setDemoMode] = useState<boolean>(() => loadDemoMode(loadKeys()));
  const [realModels, setRealModels] = useState<ModelConfig[]>(() => loadRealModels());
  const [demoModels, setDemoModels] = useState<ModelConfig[]>(() => createDemoModels());
  const [switchMode, setSwitchMode] = useState<SwitchMode>(() => loadSwitchMode());
  const [selectedModelId, setSelectedModelId] = useState<string | null>(() =>
    loadSelectedModelId()
  );
  const [systemPrompt, setSystemPrompt] = useState<string>(() => loadSystemPrompt());
  const [threads, setThreads] = useState<ChatThread[]>(() => loadThreads());
  const [activeThreadId, setActiveThreadId] = useState<string | null>(
    () => loadThreads()[0]?.id ?? null
  );
  const [activeArtifact, setActiveArtifact] = useState<ArtifactItem | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([
    { id: makeId(), time: new Date().toLocaleTimeString("pl-PL"), text: "Gotowy do pracy." },
  ]);
  const [prompt, setPrompt] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [sessionTokens, setSessionTokens] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const activeList = demoMode ? demoModels : realModels;
  const setActiveList = demoMode ? setDemoModels : setRealModels;

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? null,
    [threads, activeThreadId]
  );
  const messages = activeThread?.messages ?? [];

  const currentModel = useMemo(
    () => resolveActiveModel(activeList, keys, switchMode, selectedModelId),
    [activeList, keys, switchMode, selectedModelId]
  );

  const readyCount = useMemo(
    () => activeList.filter((m) => isModelReady(m, keys)).length,
    [activeList, keys]
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("cascade_theme_v1", theme);
  }, [theme]);

  useEffect(() => {
    if (!demoMode) saveRealModels(realModels);
  }, [realModels, demoMode]);

  useEffect(() => {
    saveThreads(threads);
  }, [threads]);

  useEffect(() => {
    saveSwitchMode(switchMode);
  }, [switchMode]);

  useEffect(() => {
    saveSelectedModelId(selectedModelId);
  }, [selectedModelId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, messages[messages.length - 1]?.content]);

  useEffect(() => {
    if (logsOpen) logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs, logsOpen]);

  const addLog = (text: string) => {
    setLogs((prev) => [
      ...prev.slice(-80),
      { id: makeId(), time: new Date().toLocaleTimeString("pl-PL"), text },
    ]);
  };

  const updateThreadMessages = (
    threadId: string,
    updater: (prev: ChatMessage[]) => ChatMessage[]
  ) => {
    setThreads((prev) =>
      prev.map((t) =>
        t.id === threadId ? { ...t, updatedAt: Date.now(), messages: updater(t.messages) } : t
      )
    );
  };

  const handleNewChat = () => {
    if (isBusy) return;
    setActiveThreadId(null);
    setActiveArtifact(null);
    setCascadeOpen(false);
    textareaRef.current?.focus();
  };

  const handleDeleteThread = (threadId: string) => {
    if (isBusy && threadId === activeThreadId) return;
    setThreads((prev) => {
      const filtered = prev.filter((t) => t.id !== threadId);
      if (activeThreadId === threadId) {
        setActiveThreadId(filtered[0]?.id ?? null);
        setActiveArtifact(null);
      }
      return filtered;
    });
  };

  const handleSelectModel = (modelId: string) => {
    const target = activeList.find((m) => m.id === modelId);
    if (!target) return;
    setSelectedModelId(modelId);
    setSwitchMode("manual");
    setCascadeOpen(false);
    addLog(`Przełączono aktywny model na: ${target.name}.`);
  };

  const handleQuickFamilySwitch = (family: ModelFamily) => {
    const readyInFamily = activeList.find(
      (m) => m.family === family && isModelReady(m, keys)
    );
    if (readyInFamily) {
      setSelectedModelId(readyInFamily.id);
      setSwitchMode("manual");
      addLog(`Przełączono na ${readyInFamily.name}.`);
      return;
    }
    if (!demoMode) {
      setKeysModalOpen(true);
    } else {
      setCascadeOpen(true);
    }
  };

  const handleMoveModel = (modelId: string, direction: -1 | 1) => {
    setActiveList((prev) => {
      const index = prev.findIndex((m) => m.id === modelId);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const handleToggleModel = (modelId: string) => {
    setActiveList((prev) =>
      prev.map((m) => (m.id === modelId ? { ...m, enabled: !m.enabled } : m))
    );
  };

  const handleUnlockModel = (modelId: string) => {
    setActiveList((prev) =>
      prev.map((m) =>
        m.id === modelId
          ? {
              ...m,
              exhausted: false,
              exhaustReason: "",
              usedTokens: m.usedTokens >= m.tokenLimit ? 0 : m.usedTokens,
            }
          : m
      )
    );
  };

  const handleChangeLimit = (modelId: string, limit: number) => {
    setActiveList((prev) =>
      prev.map((m) => {
        if (m.id !== modelId) return m;
        const exhausted = m.usedTokens >= limit;
        return {
          ...m,
          tokenLimit: limit,
          exhausted,
          exhaustReason: exhausted ? "Przekroczono limit" : "",
        };
      })
    );
  };

  const applyPreset = (limit: number) => {
    setActiveList((prev) =>
      prev.map((m) => ({
        ...m,
        tokenLimit: limit,
        exhausted: m.usedTokens >= limit,
        exhaustReason: m.usedTokens >= limit ? "Przekroczono limit" : "",
      }))
    );
    addLog(`Ustawiono limit ${limit} tokenów na model.`);
  };

  const applyDefaults = () => {
    setActiveList((prev) =>
      prev.map((m) => ({
        ...m,
        tokenLimit: m.defaultLimit,
        exhausted: m.usedTokens >= m.defaultLimit,
        exhaustReason: m.usedTokens >= m.defaultLimit ? "Przekroczono limit" : "",
      }))
    );
    addLog("Przywrócono domyślne limity tokenów.");
  };

  const handleResetQuotas = () => {
    setActiveList((prev) =>
      prev.map((m) => ({ ...m, usedTokens: 0, exhausted: false, exhaustReason: "" }))
    );
    if (activeThreadId) {
      updateThreadMessages(activeThreadId, (prev) => [
        ...prev,
        {
          id: makeId(),
          kind: "system-switch",
          content: "Liczniki tokenów zostały wyzerowane.",
        },
      ]);
    }
    addLog("Zresetowano zużycie tokenów.");
  };

  const handleToggleDemo = (checked: boolean) => {
    setDemoMode(checked);
    saveDemoMode(checked);
    if (!checked && !hasAnyConfiguredProvider(keys)) {
      setKeysModalOpen(true);
    }
    addLog(checked ? "Włączono Tryb Demo." : "Przełączono na własne klucze API.");
  };

  const handleSaveKeys = (newKeys: ApiKeys) => {
    setKeys(newKeys);
    saveKeys(newKeys);
    if (hasAnyConfiguredProvider(newKeys)) {
      setDemoMode(false);
      saveDemoMode(false);
      const firstReady = realModels.find((m) => hasKeyForProvider(m.provider, newKeys) && m.enabled);
      if (firstReady && (!selectedModelId || selectedModelId.startsWith("demo-"))) {
        setSelectedModelId(firstReady.id);
      }
    }
    setKeysModalOpen(false);
    addLog("Zapisano konfigurację kluczy API.");
  };

  const handleSyncFree = async () => {
    try {
      addLog("Pobieranie listy :free z OpenRouter...");
      const freeModels = await fetchOpenRouterFreeModels();
      let added = 0;
      setRealModels((prev) => {
        const next = [...prev];
        for (const fm of freeModels.slice(0, 6)) {
          if (!next.some((m) => m.id === fm.id)) {
            next.push({
              id: fm.id,
              name: fm.name || fm.id,
              provider: "openrouter",
              family: "Inne",
              note: `Wykryto na żywo (kontekst ${(fm.context_length ?? 0).toLocaleString("pl-PL")})`,
              defaultLimit: 40_000,
              tokenLimit: 40_000,
              usedTokens: 0,
              exhausted: false,
              exhaustReason: "",
              enabled: true,
            });
            added++;
          }
        }
        return next;
      });
      addLog(`OpenRouter: wykryto ${freeModels.length} modeli :free (dodano ${added}).`);
    } catch (err) {
      addLog(`Błąd OpenRouter: ${err instanceof Error ? err.message : "Błąd"}`);
    }
  };

  const handleDetectOllama = async () => {
    const installed = await fetchOllamaLocalModels();
    if (installed.length === 0) {
      throw new Error(
        "Ollama działa, ale nie ma jeszcze pobranych modeli (użyj np. ollama pull qwen3)."
      );
    }
    setRealModels((prev) => {
      const withoutDefaultOllama = prev.filter((m) => m.provider !== "ollama");
      const detected: ModelConfig[] = installed.map((name) => ({
        id: name,
        name: `Ollama: ${name}`,
        provider: "ollama",
        family: "Inne",
        note: "Lokalny model — 0 zł, bez limitów dziennych",
        defaultLimit: 999_999,
        tokenLimit: 999_999,
        usedTokens: 0,
        exhausted: false,
        exhaustReason: "",
        enabled: true,
      }));
      return [...withoutDefaultOllama, ...detected];
    });
    addLog(`Ollama: wykryto lokalne modele (${installed.join(", ")}).`);
  };

  const sendText = async (rawText: string) => {
    if (isBusy) return;
    const text = rawText.trim();
    if (!text) return;

    const userMsg: ChatMessage = { id: makeId(), kind: "user", content: text };
    const assistantMsgId = makeId();
    const assistantPlaceholder: ChatMessage = {
      id: assistantMsgId,
      kind: "assistant",
      content: "",
      streaming: true,
    };

    const targetThreadId = activeThreadId ?? makeId();
    const existingMessages = activeThread?.messages ?? [];

    if (!currentModel) {
      const errMsg: ChatMessage = {
        id: makeId(),
        kind: "system-error",
        content: "Brak aktywnych modeli. Wybierz model lub dodaj klucz API w ustawieniach.",
      };
      if (!activeThreadId) {
        setThreads((prev) => [
          {
            id: targetThreadId,
            title: text.slice(0, 42) + (text.length > 42 ? "…" : ""),
            updatedAt: Date.now(),
            messages: [userMsg, errMsg],
          },
          ...prev,
        ]);
        setActiveThreadId(targetThreadId);
      } else {
        updateThreadMessages(targetThreadId, (prev) => [...prev, userMsg, errMsg]);
      }
      return;
    }

    const historyForApi: ApiHistoryItem[] = [
      ...existingMessages
        .filter(
          (m): m is ChatMessage & { kind: "user" | "assistant" } =>
            m.kind === "user" || m.kind === "assistant"
        )
        .map((m) => ({ role: m.kind, content: m.content })),
      { role: "user", content: text },
    ];

    if (!activeThreadId) {
      const title = text.slice(0, 42) + (text.length > 42 ? "…" : "");
      setThreads((prev) => [
        {
          id: targetThreadId,
          title,
          updatedAt: Date.now(),
          messages: [userMsg, assistantPlaceholder],
        },
        ...prev,
      ]);
      setActiveThreadId(targetThreadId);
    } else {
      updateThreadMessages(targetThreadId, (prev) => [...prev, userMsg, assistantPlaceholder]);
    }

    setPrompt("");
    setCascadeOpen(false);
    if (textareaRef.current) textareaRef.current.style.height = "auto";

    const controller = new AbortController();
    abortRef.current = controller;
    setIsBusy(true);

    try {
      await runCascade({
        list: activeList,
        keys,
        switchMode,
        selectedModelId,
        history: historyForApi,
        systemPrompt,
        signal: controller.signal,
        onModelStart: () => {
          updateThreadMessages(targetThreadId, (prev) =>
            prev.map((m) => (m.id === assistantMsgId ? { ...m, content: "", streaming: true } : m))
          );
        },
        onChunk: (partial) => {
          updateThreadMessages(targetThreadId, (prev) =>
            prev.map((m) => (m.id === assistantMsgId ? { ...m, content: partial } : m))
          );
        },
        onSuccess: ({ model, tierNumber, reply, tokens, ms }) => {
          updateThreadMessages(targetThreadId, (prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    content: reply,
                    streaming: false,
                    meta: {
                      modelName: model.name,
                      provider: model.provider,
                      tierNumber,
                      tokens,
                      ms,
                    },
                  }
                : m
            )
          );
          setSessionTokens((prev) => prev + tokens);
          const autoArtifact = extractLatestArtifact(reply);
          if (autoArtifact) setActiveArtifact(autoArtifact);
        },
        onAborted: (partial, model, tierNumber) => {
          updateThreadMessages(targetThreadId, (prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    content: partial || "(Generowanie zatrzymane)",
                    streaming: false,
                    meta: {
                      modelName: `${model.name} (przerwano)`,
                      provider: model.provider,
                      tierNumber,
                      tokens: Math.ceil(partial.length / 4),
                      ms: 0,
                    },
                  }
                : m
            )
          );
        },
        onSwitch: (notice) => {
          updateThreadMessages(targetThreadId, (prev) => [
            ...prev,
            { id: makeId(), kind: "system-switch", content: notice },
          ]);
        },
        onError: (errMsg) => {
          updateThreadMessages(targetThreadId, (prev) => [
            ...prev.filter((m) => m.id !== assistantMsgId),
            { id: makeId(), kind: "system-error", content: errMsg },
          ]);
        },
        onLog: addLog,
        onModelsMutated: (updatedList) => {
          setActiveList(updatedList);
        },
      });
    } finally {
      abortRef.current = null;
      setIsBusy(false);
      textareaRef.current?.focus();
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

  const activePctLeft = currentModel
    ? Math.max(
        0,
        100 - Math.round((currentModel.usedTokens / Math.max(1, currentModel.tokenLimit)) * 100)
      )
    : 0;

  const composerElement = (
    <div className="c-composer-wrap">
      <CascadePopover
        open={cascadeOpen}
        models={activeList}
        keys={keys}
        currentModelId={currentModel?.id ?? null}
        readyCount={readyCount}
        switchMode={switchMode}
        onChangeSwitchMode={(mode) => {
          setSwitchMode(mode);
          addLog(
            mode === "cascade"
              ? "Tryb: Auto-kaskada między modelami."
              : "Tryb: Ręczny wybór aktywnego modelu."
          );
        }}
        onSelectModel={handleSelectModel}
        onClose={() => setCascadeOpen(false)}
        onMove={handleMoveModel}
        onToggle={handleToggleModel}
        onUnlock={handleUnlockModel}
        onChangeLimit={handleChangeLimit}
        onApplyPreset={applyPreset}
        onApplyDefaults={applyDefaults}
        onResetQuotas={handleResetQuotas}
        onSyncFree={() => void handleSyncFree()}
        onOpenKeys={() => {
          setCascadeOpen(false);
          setKeysModalOpen(true);
        }}
      />

      {systemPromptOpen && (
        <div className="c-system-popover">
          <div className="c-popover-head">
            <strong>Instrukcja systemowa (System Prompt)</strong>
            <button
              type="button"
              className="c-icon-btn"
              onClick={() => setSystemPromptOpen(false)}
              aria-label="Zamknij instrukcję systemową"
            >
              <X size={15} />
            </button>
          </div>
          <textarea
            rows={3}
            value={systemPrompt}
            onChange={(e) => {
              setSystemPrompt(e.target.value);
              saveSystemPrompt(e.target.value);
            }}
            placeholder="Np. Odpowiadaj zwięźle po polsku, używaj przykładów kodu..."
          />
        </div>
      )}

      <form className="c-composer" onSubmit={handleSubmit}>
        <textarea
          ref={textareaRef}
          rows={1}
          value={prompt}
          onKeyDown={handleKeyDown}
          onChange={(e) => {
            setPrompt(e.target.value);
            e.target.style.height = "auto";
            e.target.style.height = `${Math.min(180, e.target.scrollHeight)}px`;
          }}
          placeholder="Napisz wiadomość..."
        />
        <div className="c-composer-bar">
          <div className="c-composer-left">
            <button
              type="button"
              className={`c-chip-btn ${systemPromptOpen || systemPrompt.trim() ? "is-lit" : ""}`}
              onClick={() => {
                setCascadeOpen(false);
                setSystemPromptOpen((v) => !v);
              }}
            >
              <SlidersHorizontal size={13} />
              <span>Instrukcja</span>
            </button>

            <button
              type="button"
              className="c-chip-btn"
              onClick={() => handleToggleDemo(!demoMode)}
              title="Przełącz między trybem demonstracyjnym a własnymi kluczami API"
            >
              <span>{demoMode ? "Tryb Demo" : "Własne API"}</span>
            </button>
          </div>

          <div className="c-composer-right">
            <div className="c-family-switcher" role="group" aria-label="Szybkie przełączanie modelu">
              {QUICK_FAMILIES.map((fam) => {
                const isSelectedFamily = currentModel?.family === fam;
                const hasReadyInFamily = activeList.some(
                  (m) => m.family === fam && isModelReady(m, keys)
                );
                return (
                  <button
                    key={fam}
                    type="button"
                    className={`c-family-btn ${isSelectedFamily ? "is-active" : ""} ${
                      !hasReadyInFamily ? "is-unconfigured" : ""
                    }`}
                    onClick={() => handleQuickFamilySwitch(fam)}
                    title={
                      hasReadyInFamily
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
              className={`c-model-selector ${cascadeOpen ? "is-open" : ""}`}
              onClick={() => {
                setSystemPromptOpen(false);
                setCascadeOpen((v) => !v);
              }}
              title="Wybierz konkretny model lub skonfiguruj kaskadę"
            >
              <span className="c-model-selector-name">
                {currentModel ? currentModel.name : "Brak modelu"}
              </span>
              {currentModel && (
                <span className="c-model-selector-pct font-mono tabular-nums">
                  {activePctLeft}%
                </span>
              )}
              <ChevronDown size={14} />
            </button>

            {isBusy ? (
              <button
                type="button"
                className="c-send-btn is-stop"
                onClick={() => abortRef.current?.abort()}
                title="Zatrzymaj generowanie"
                aria-label="Zatrzymaj generowanie"
              >
                <Square size={13} fill="currentColor" />
              </button>
            ) : (
              <button
                type="submit"
                className="c-send-btn"
                disabled={!prompt.trim()}
                title="Wyślij (Enter)"
                aria-label="Wyślij wiadomość"
              >
                <ArrowUp size={16} />
              </button>
            )}
          </div>
        </div>
      </form>
    </div>
  );

  return (
    <div
      className={[
        "claude-shell",
        sidebarOpen ? "sidebar-open" : "sidebar-closed",
        activeArtifact ? "has-artifact" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {/* Lewy panel: Historia rozmów */}
      <aside className="c-sidebar">
        <div className="c-sidebar-top">
          <div className="c-brand">
            <BrandSpark size={18} />
            <span>Kaskada AI</span>
          </div>
          <button
            type="button"
            className="c-icon-btn"
            onClick={() => setSidebarOpen(false)}
            title="Zwiń panel"
            aria-label="Zwiń panel"
          >
            <PanelLeft size={16} />
          </button>
        </div>

        <button type="button" className="c-new-chat-btn" onClick={handleNewChat}>
          <Plus size={15} />
          <span>Nowy czat</span>
        </button>

        <div className="c-threads-label">Ostatnie rozmowy</div>
        <div className="c-threads-scroll">
          {threads.length === 0 ? (
            <div className="c-threads-empty">Brak zapisanych rozmów.</div>
          ) : (
            threads.map((thread) => (
              <div
                key={thread.id}
                className={`c-thread-item ${thread.id === activeThreadId ? "is-active" : ""}`}
                onClick={() => {
                  if (!isBusy) {
                    setActiveThreadId(thread.id);
                    setActiveArtifact(null);
                  }
                }}
              >
                <span className="c-thread-title" title={thread.title}>
                  {thread.title}
                </span>
                <button
                  type="button"
                  className="c-thread-delete"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteThread(thread.id);
                  }}
                  title="Usuń rozmowę"
                  aria-label="Usuń rozmowę"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))
          )}
        </div>

        <div className="c-sidebar-footer">
          <div className="c-footer-stats font-mono tabular-nums">
            Sesja: {sessionTokens.toLocaleString("pl-PL")} tokenów
          </div>
          <div className="c-footer-actions">
            <button
              type="button"
              className="c-footer-btn"
              onClick={() => setKeysModalOpen(true)}
            >
              <KeyRound size={12} />
              <span>Klucze API</span>
            </button>
            <button
              type="button"
              className="c-footer-btn"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            >
              {theme === "dark" ? <Sun size={12} /> : <Moon size={12} />}
              <span>{theme === "dark" ? "Jasny" : "Ciemny"}</span>
            </button>
            <button
              type="button"
              className="c-footer-btn font-mono tabular-nums"
              onClick={() => setLogsOpen((v) => !v)}
            >
              <ScrollText size={12} />
              <span>Logi ({logs.length})</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Środkowy obszar czatu */}
      <main className="c-main">
        <header className="c-topbar">
          <div className="c-topbar-left">
            {!sidebarOpen && (
              <button
                type="button"
                className="c-icon-btn"
                onClick={() => setSidebarOpen(true)}
                title="Otwórz historię rozmów"
                aria-label="Otwórz historię rozmów"
              >
                <PanelLeft size={16} />
              </button>
            )}
            <span className="c-topbar-title">
              {activeThread ? activeThread.title : "Nowa rozmowa"}
            </span>
            <span className="c-topbar-meta" aria-hidden="true">
              ·
            </span>
            <span className="c-topbar-meta">
              {demoMode ? "Tryb Demo" : "Własne klucze API"}
            </span>
          </div>
          <div className="c-topbar-right">
            <button
              type="button"
              className="c-topbar-action"
              onClick={() => setKeysModalOpen(true)}
            >
              <KeyRound size={14} />
              <span>Klucze API</span>
            </button>
          </div>
        </header>

        {messages.length === 0 ? (
          <div className="c-welcome-screen">
            <div className="c-welcome-inner">
              <div className="c-welcome-heading">
                <BrandSpark size={30} />
                <h1>{getGreeting()}</h1>
              </div>
              <p className="c-welcome-sub">
                {currentModel
                  ? `Aktywny model: ${currentModel.name}. Przełączaj między GPT, Claude i Gemini poniżej lub dodaj własne klucze API.`
                  : "Dodaj własny klucz API (GPT, Claude, Gemini) lub włącz Tryb Demo, aby rozpocząć."}
              </p>
              {composerElement}
              <div className="c-starters">
                {STARTER_PROMPTS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className="c-starter-chip"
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
            <div className="c-chat-scroll">
              <div className="c-chat-column">
                {messages.map((msg) => {
                  if (msg.kind === "system-switch") {
                    return (
                      <div key={msg.id} className="c-switch-divider">
                        <span>{msg.content}</span>
                      </div>
                    );
                  }
                  if (msg.kind === "system-error") {
                    return (
                      <div key={msg.id} className="c-error-banner">
                        {msg.content}
                      </div>
                    );
                  }
                  if (msg.kind === "user") {
                    return (
                      <div key={msg.id} className="c-user-row">
                        <div className="c-user-bubble">
                          <MarkdownContent content={msg.content} />
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div key={msg.id} className="c-assistant-row">
                      <div className="c-assistant-avatar">
                        <BrandSpark size={15} />
                      </div>
                      <div className="c-assistant-body">
                        <div className={`c-prose ${msg.streaming ? "streaming-cursor" : ""}`}>
                          <MarkdownContent
                            content={msg.content}
                            onOpenArtifact={(art) => setActiveArtifact(art)}
                          />
                        </div>
                        {msg.meta && (
                          <div className="c-assistant-meta font-mono tabular-nums">
                            <span>{msg.meta.modelName}</span>
                            <span aria-hidden="true">·</span>
                            <span>{msg.meta.tokens.toLocaleString("pl-PL")} tok</span>
                            {msg.meta.ms > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{msg.meta.ms} ms</span>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                <div ref={chatEndRef} />
              </div>
            </div>
            <div className="c-bottom-dock">
              {composerElement}
              <div className="c-disclaimer">
                {switchMode === "manual"
                  ? "Tryb wyboru modelu · Możesz swobodnie przełączać między GPT, Claude i Gemini w jednej rozmowie"
                  : "Tryb Auto-kaskada · Po wyczerpaniu limitu automatycznie przełącza na kolejny model"}
              </div>
            </div>
          </>
        )}

        {logsOpen && (
          <div className="c-logs-drawer">
            <div className="c-logs-header">
              <span>Dziennik zdarzeń modeli</span>
              <button
                type="button"
                className="c-icon-btn"
                onClick={() => setLogsOpen(false)}
                aria-label="Zamknij dziennik"
              >
                <X size={14} />
              </button>
            </div>
            <div className="c-logs-body">
              {logs.map((entry) => (
                <div key={entry.id}>
                  [{entry.time}] {entry.text}
                </div>
              ))}
              <div ref={logEndRef} />
            </div>
          </div>
        )}
      </main>

      {/* Prawy panel: Artifacts */}
      <ArtifactsPanel artifact={activeArtifact} onClose={() => setActiveArtifact(null)} />

      <KeysModal
        open={keysModalOpen}
        initialKeys={keys}
        onClose={() => setKeysModalOpen(false)}
        onSave={handleSaveKeys}
        onDetectOllama={handleDetectOllama}
      />
    </div>
  );
}

export default App;
