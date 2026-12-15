import { useEffect, useRef, useState, type Dispatch, type FormEvent, type KeyboardEvent, type MutableRefObject, type SetStateAction } from "react";
import { extractLatestArtifact } from "../components/MarkdownContent";
import type { AccountSettingsSection } from "../components/AccountSettingsModal";
import { runCascade } from "../services/cascade";
import { NETWORK_ERROR_STATUS } from "../services/directProviders";
import { classifyProviderError, ProviderApiError } from "../services/errors";
import { sanitizeFirestoreId } from "../services/firebaseSync";
import { getStoredGitHubToken } from "../services/githubService";
import { isAbortError, streamFromModel } from "../services/providers";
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
  SwitchMode,
} from "../types";
import { MAX_ATTACHMENTS_PER_MESSAGE } from "../utils/attachments";
import { makeId } from "../utils/chat";
import { calculateMessageCostUsd } from "../utils/cost";
import { saveCompareModelIds } from "../utils/storage";
import { addUsage, saveUsage, type UsageLedger } from "../utils/usage";

interface UseChatExecutionOptions {
  isBusy: boolean;
  setIsBusy: Dispatch<SetStateAction<boolean>>;
  keys: ApiKeys;
  serverGeminiReady?: boolean;
  brokenModelIds?: ReadonlySet<string>;
  onModelIssue?: (modelId: string, reason: string | null) => void;
  models: ModelConfig[];
  setModels: Dispatch<SetStateAction<ModelConfig[]>>;
  switchMode: SwitchMode;
  setSwitchMode: Dispatch<SetStateAction<SwitchMode>>;
  selectedModelId: string | null;
  setSelectedModelId: Dispatch<SetStateAction<string | null>>;
  systemPrompt: string;
  readyModels: ModelConfig[];
  currentModel: ModelConfig | null;
  activeThread: ChatThread | null;
  activeThreadId: string | null;
  selectedGroupFilter: string;
  setThreads: Dispatch<SetStateAction<ChatThread[]>>;
  setActiveThreadId: Dispatch<SetStateAction<string | null>>;
  setActiveArtifact: Dispatch<SetStateAction<ArtifactItem | null>>;
  compareMode: boolean;
  compareModelIds: string[];
  setCompareModelIds: Dispatch<SetStateAction<string[]>>;
  pendingAttachments: ChatAttachment[];
  setPendingAttachments: Dispatch<SetStateAction<ChatAttachment[]>>;
  setAttachmentNotice: Dispatch<SetStateAction<string>>;
  prompt: string;
  setPrompt: Dispatch<SetStateAction<string>>;
  setModelMenuOpen: Dispatch<SetStateAction<boolean>>;
  setRetryMenuMsgId: Dispatch<SetStateAction<string | null>>;
  editingDraft: string;
  setEditingMsgId: Dispatch<SetStateAction<string | null>>;
  setEditingDraft: Dispatch<SetStateAction<string>>;
  selectedGithubRepo: string;
  repoFilesList: string[];
  textareaRef: MutableRefObject<HTMLTextAreaElement | null>;
  setUsage: Dispatch<SetStateAction<UsageLedger>>;
  openAccountSettings: (section?: AccountSettingsSection) => void;
  scheduleCloudPrefSync: (
    partial: Partial<{
      theme: "dark" | "light";
      switchMode: SwitchMode;
      selectedModelId: string;
      systemPrompt: string;
    }>
  ) => void;
  updateThreadMessages: (threadId: string, updater: (prev: ChatMessage[]) => ChatMessage[]) => void;
  syncThreadAfterTurn: (threadId: string, removedMessageIds?: string[]) => void;
  handleSelectThread: (threadId: string) => Promise<void>;
}

export function useChatExecution({
  isBusy,
  setIsBusy,
  keys,
  serverGeminiReady = false,
  brokenModelIds,
  onModelIssue,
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
  selectedGroupFilter,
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
  textareaRef,
  setUsage,
  openAccountSettings,
  scheduleCloudPrefSync,
  updateThreadMessages,
  syncThreadAfterTurn,
  handleSelectThread,
}: UseChatExecutionOptions) {
  const [nowTick, setNowTick] = useState(() => Date.now());
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!isBusy) return;
    setNowTick(Date.now());
    const timer = window.setInterval(() => {
      setNowTick(Date.now());
    }, 200);
    return () => window.clearInterval(timer);
  }, [isBusy]);

  const recordUsage = (model: ModelConfig, meta: MessageMeta) => {
    setUsage((prev) => {
      const next = addUsage(prev, calculateMessageCostUsd(meta, model), meta.tokens);
      saveUsage(next);
      return next;
    });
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
      const recordRuntimeIssueIfNeeded = (model: ModelConfig, err: unknown, message: string) => {
        if (model.provider !== "nvidia" && model.provider !== "ollama") return;
        const status = err instanceof ProviderApiError ? err.status : undefined;
        const kind = classifyProviderError(err);
        if (
          status === NETWORK_ERROR_STATUS ||
          kind === "unavailable" ||
          status === 404 ||
          status === 502 ||
          status === 503
        ) {
          onModelIssue?.(model.id, message);
        }
      };

      await runCascade({
        list: models,
        keys,
        serverGeminiReady,
        brokenModelIds,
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
          onModelIssue?.(model.id, null);
          recordUsage(model, {
            modelName: model.name,
            provider: model.provider,
            tokens,
            inputTokens,
            outputTokens,
            ms,
          });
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
        onModelError: (failedModel, err, message) => {
          recordRuntimeIssueIfNeeded(failedModel, err, message);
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

            onModelIssue?.(model.id, null);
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
            if (!isAbortError(err) && (model.provider === "nvidia" || model.provider === "ollama")) {
              const status = err instanceof ProviderApiError ? err.status : undefined;
              if (status === NETWORK_ERROR_STATUS || classifyProviderError(err) === "unavailable") {
                onModelIssue?.(model.id, msg);
              }
            }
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

  const sendText = async (rawText: string, extraAttachments: ChatAttachment[] = []) => {
    if (isBusy) return;
    const text = rawText.trim();
    const extraNames = new Set(extraAttachments.map((a) => a.name));
    const attachmentsToSend = [
      ...pendingAttachments.filter((a) => !extraNames.has(a.name)),
      ...extraAttachments,
    ].slice(0, MAX_ATTACHMENTS_PER_MESSAGE);

    if (!text && attachmentsToSend.length === 0) return;
    if (activeThread && activeThread.messagesLoaded === false) {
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
    setAttachmentNotice(
      !compareMode && currentModel?.vision === false && attachmentsToSend.some((a) => a.kind === "image")
        ? `${currentModel.name} nie obsługuje obrazów — obraz zostanie pominięty. Wybierz model z wizją (np. GPT, Claude, Gemini).`
        : ""
    );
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

  const sendRepoFileToAi = (path: string, content: string): string | null => {
    if (isBusy) return "Poczekaj na zakończenie obecnej odpowiedzi AI.";
    if (content.length > 200_000) {
      return "Plik jest za duży, aby przekazać go modelowi w całości.";
    }
    const attachment: ChatAttachment = {
      id: makeId(),
      name: path,
      mimeType: "text/plain",
      kind: "text",
      size: new Blob([content]).size,
      textContent: content,
    };
    void sendText(
      `Przeanalizuj wczytany plik \`${path}\` i zaproponuj lub przygotuj dalsze zmiany.`,
      [attachment]
    );
    return null;
  };

  const handleRetryWithModel = async (assistantMsgId: string, model: ModelConfig) => {
    if (isBusy || !activeThread) return;
    const msgIdx = activeThread.messages.findIndex((m) => m.id === assistantMsgId);
    if (msgIdx < 0) return;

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
    isBusy,
    nowTick,
    abortRef,
    addRepoFileAttachment,
    sendText,
    sendRepoFileToAi,
    handleRetryWithModel,
    handleSaveEditedPrompt,
    handleSelectCompareWinner,
    handleToggleCompareModel,
    handleSubmit,
    handleKeyDown,
  };
}
