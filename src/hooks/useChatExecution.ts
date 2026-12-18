import { useEffect, useRef, useState, type Dispatch, type FormEvent, type KeyboardEvent, type MutableRefObject, type SetStateAction } from "react";
import { composeSystemPrompt } from "../utils/context";
import { pushVariant } from "../utils/versions";
import { formatToolResults, MAX_TOOL_ROUNDS, parseToolCalls, runTool } from "../utils/tools";
import { recordComparisonPick } from "../utils/compareStats";
import { generateImage } from "../services/imageGen";
import { extractCodeBlocks, isAgentMode, MAX_AGENT_TEST_ROUNDS } from "../utils/agent";
import { formatTestReport, isTestCode, runTestsInSandbox, type TestRunReport } from "../services/testRunner";
import type { GitHubAutoActionState } from "../components/RepoFileContext";
import { extractLatestArtifact } from "../components/MarkdownContent";
import type { AccountSettingsSection } from "../components/AccountSettingsModal";
import { runCascade } from "../services/cascade";
import { NETWORK_ERROR_STATUS, streamDirect } from "../services/directProviders";
import { classifyProviderError, ProviderApiError } from "../services/errors";
import { sanitizeFirestoreId } from "../services/firebaseSync";
import {
  applyCommit,
  executeGitHubAction,
  getStoredGitHubToken,
  GitHubHttpError,
  previewCommit,
} from "../services/githubService";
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
import { buildGitHubActionKey, extractGitHubActions, type ParsedGitHubActionBlock } from "../utils/githubActions";
import { saveCompareModelIds } from "../utils/storage";
import { addUsage, appendUsageLog, saveUsage, type UsageLedger } from "../utils/usage";

const MAX_AUTO_GITHUB_ROUNDS = 5;

/** Uruchamia testy i czeka na wynik (albo anulowanie / limit czasu). */
function runTestsOnce(lang: string, code: string, signal: AbortSignal): Promise<TestRunReport | null> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (r: TestRunReport | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(r);
    };
    const cancel = runTestsInSandbox(lang, code, (report) => {
      if (report.status !== "running") done(report);
    });
    const timer = window.setTimeout(() => { cancel(); done(null); }, 15_000);
    signal.addEventListener("abort", () => { cancel(); done(null); }, { once: true });
  });
}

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
  githubAutoApprove: boolean;
  refreshRepoTree: () => void;
  setGithubActionState: (key: string, state: GitHubAutoActionState) => void;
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
  githubAutoApprove,
  refreshRepoTree,
  setGithubActionState,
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

  const modelsRef = useRef(models);
  modelsRef.current = models;
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const switchModeRef = useRef(switchMode);
  switchModeRef.current = switchMode;
  const selectedModelIdRef = useRef(selectedModelId);
  selectedModelIdRef.current = selectedModelId;
  const systemPromptRef = useRef(systemPrompt);
  systemPromptRef.current = systemPrompt;
  const selectedGithubRepoRef = useRef(selectedGithubRepo);
  selectedGithubRepoRef.current = selectedGithubRepo;
  const repoFilesListRef = useRef(repoFilesList);
  repoFilesListRef.current = repoFilesList;
  const selectedGroupFilterRef = useRef(selectedGroupFilter);
  selectedGroupFilterRef.current = selectedGroupFilter;
  const activeThreadRef = useRef(activeThread);
  activeThreadRef.current = activeThread;
  const githubAutoApproveRef = useRef(githubAutoApprove);
  githubAutoApproveRef.current = githubAutoApprove;

  useEffect(() => {
    if (!isBusy) return;
    setNowTick(Date.now());
    const timer = window.setInterval(() => {
      setNowTick(Date.now());
    }, 200);
    return () => window.clearInterval(timer);
  }, [isBusy]);

  const recordUsage = (model: ModelConfig, meta: MessageMeta) => {
    appendUsageLog({ at: Date.now(), model: model.name, usd: calculateMessageCostUsd(meta, model), tokens: meta.tokens });
    setUsage((prev) => {
      const next = addUsage(prev, calculateMessageCostUsd(meta, model), meta.tokens);
      saveUsage(next);
      return next;
    });
  };

  const buildEffectiveSystemPrompt = (rawBasePrompt: string, skipAutoForCompare = false) => {
    // Nowa rozmowa nie jest jeszcze aktywnym wątkiem — wtedy projekt wynika z wybranego filtru.
    const filter = selectedGroupFilterRef.current;
    const projectId =
      activeThreadRef.current?.groupId ||
      (!activeThreadRef.current && filter !== "__all__" && filter !== "__ungrouped__" ? filter : "");
    const basePrompt = composeSystemPrompt(rawBasePrompt, projectId);
    const token = getStoredGitHubToken();
    if (!token) return basePrompt;

    const activeRepo = selectedGithubRepoRef.current;
    const files = repoFilesListRef.current;
    const autoMode = !skipAutoForCompare && githubAutoApproveRef.current;

    const repoHint = activeRepo
      ? `Domyślne aktywne repozytorium GitHub użytkownika w tym czacie to: "${activeRepo}".`
      : `Użytkownik ma połączone konto GitHub API. Jeśli wskaże repozytorium w wiadomości (np. "owner/repo" lub samo "repo"), użyj go.`;

    const filesTreeHint =
      activeRepo && files.length > 0
        ? `\nIstniejące pliki w repozytorium "${activeRepo}" (${files.length} plików):\n${files.slice(0, 80).map((f) => `- ${f}`).join("\n")}${files.length > 80 ? `\n... oraz ${files.length - 80} innych plików` : ""}\n`
        : "";

    const modeHint = autoMode
      ? `TRYB AUTOMATYCZNY AKTYWNY: Użytkownik udzielił już stałego pozwolenia na odczyt, tworzenie, edycję plików, zakładanie gałęzi i PR-ów na GitHubie.
- NIE pytaj użytkownika o pozwolenie, potwierdzenie ani zgodę przed odczytem, napisaniem czy utworzeniem pliku — od razu emituj odpowiednie bloki \`\`\`github-action\`\`\`.
- Po bloku "read_file" aplikacja automatycznie odczyta plik i zwróci jego zawartość w kolejnej wiadomości, abyś mógł od razu kontynuować zadanie.
- Gdy tworzysz zupełnie nowy plik (który nie istnieje na liście plików), wygeneruj od razu blok "commit" (lub "create_file") bez wcześniejszego "read_file".`
      : `Możesz proponować operacje na repozytorium. Każdą użytkownik musi sam zatwierdzić na karcie — nic nie wykonuje się automatycznie.`;

    const githubInstruction = `
[NARZĘDZIA GITHUB]
${repoHint}
${filesTreeHint}
${modeHint}
Aby wywołać operację, wygeneruj blok o języku "github-action" z JSON-em.

Odczyt pliku (treść dostaniesz jako załącznik w następnej wiadomości użytkownika):
\`\`\`github-action
{ "action": "read_file", "repo": "${activeRepo || "owner/repo"}", "path": "ścieżka/do/pliku.ext" }
\`\`\`

Zapis lub utworzenie pliku:
\`\`\`github-action
{ "action": "commit", "repo": "${activeRepo || "owner/repo"}", "path": "ścieżka/do/pliku.ext", "content": "pełna nowa treść pliku", "message": "Zwięzły opis commita" }
\`\`\`

Pull Request:
\`\`\`github-action
{ "action": "pull_request", "repo": "${activeRepo || "owner/repo"}", "title": "Tytuł", "body": "Opis", "head": "gałąź-ze-zmianami" }
\`\`\`

Nowa gałąź:
\`\`\`github-action
{ "action": "create_branch", "repo": "${activeRepo || "owner/repo"}", "branch": "nowa-gałąź" }
\`\`\`

Zasady:
- NIGDY nie nadpisuj istniejącego pliku, którego pełnej treści nie widziałeś w tej rozmowie. Jeśli istnieje i chcesz go zmodyfikować, najpierw użyj read_file.
- "content" to zawsze cały plik, bez skrótów typu "reszta bez zmian".
- Nie podawaj pola "branch" przy commicie, chyba że użytkownik wskaże gałąź — aplikacja zapisze zmiany na osobnej gałęzi roboczej.`;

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

  const runAutoGitHubActionsForReply = async ({
    messageId,
    actions,
    signal,
  }: {
    messageId: string;
    actions: ParsedGitHubActionBlock[];
    signal: AbortSignal;
  }) => {
    const createdBranches = new Set<string>();
    const lastBranchByRepo = new Map<string, string>();
    const readAttachments: ChatAttachment[] = [];
    const readErrors: string[] = [];
    let anyRepoMutated = false;
    let hadReadFile = false;
    let authError = false;

    for (const entry of actions) {
      if (signal.aborted) break;
      const token = getStoredGitHubToken();
      if (!token) break;

      const actionKey = buildGitHubActionKey(messageId, entry.rawJson);
      const action = entry.payload.action?.toLowerCase();
      setGithubActionState(actionKey, { status: "running" });

      try {
        if (action === "commit" || action === "create_file" || action === "edit_file") {
          const branchOverride = !entry.payload.branch
            ? lastBranchByRepo.get(entry.payload.repo)
            : undefined;
          const prev = await previewCommit(token, entry.payload, branchOverride);
          if (signal.aborted) break;

          if (prev.after.includes("[...plik ucięty")) {
            setGithubActionState(actionKey, {
              status: "error",
              preview: prev,
              error: "Treść zawiera znacznik ucięcia — commit zablokowany.",
            });
            continue;
          }

          const branchKey = `${prev.owner}/${prev.repo}:${prev.branch}`;
          const res = await applyCommit(
            token,
            {
              ...prev,
              branchExists: prev.branchExists || createdBranches.has(branchKey),
            },
            entry.payload.message
          );
          createdBranches.add(branchKey);
          lastBranchByRepo.set(entry.payload.repo, prev.branch);
          lastBranchByRepo.set(`${prev.owner}/${prev.repo}`, prev.branch);
          anyRepoMutated = true;
          setGithubActionState(actionKey, {
            status: "done",
            preview: prev,
            result: res,
          });
        } else if (action === "create_branch") {
          const res = await executeGitHubAction(token, entry.payload);
          const createdName = entry.payload.branch || entry.payload.head;
          if (createdName) {
            lastBranchByRepo.set(entry.payload.repo, createdName);
          }
          anyRepoMutated = true;
          setGithubActionState(actionKey, { status: "done", result: res });
        } else if (action === "pull_request") {
          const inferredHead =
            entry.payload.head || entry.payload.branch || lastBranchByRepo.get(entry.payload.repo);
          const res = await executeGitHubAction(token, {
            ...entry.payload,
            ...(inferredHead ? { head: inferredHead } : {}),
          });
          anyRepoMutated = true;
          setGithubActionState(actionKey, { status: "done", result: res });
        } else if (action === "read_file") {
          hadReadFile = true;
          const res = await executeGitHubAction(token, entry.payload);
          setGithubActionState(actionKey, { status: "done", result: res });
          if (res.content !== undefined && entry.payload.path) {
            if (res.content.length > 200_000) {
              readErrors.push(`${entry.payload.path}: plik jest za duży (${res.content.length} znaków)`);
            } else if (readAttachments.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
              readErrors.push(`${entry.payload.path}: przekroczono limit ${MAX_ATTACHMENTS_PER_MESSAGE} załączników`);
            } else {
              const existingIdx = readAttachments.findIndex((a) => a.name === entry.payload.path);
              const att: ChatAttachment = {
                id: makeId(),
                name: entry.payload.path,
                mimeType: "text/plain",
                kind: "text",
                size: new Blob([res.content]).size,
                textContent: res.content,
              };
              if (existingIdx >= 0) readAttachments[existingIdx] = att;
              else readAttachments.push(att);
            }
          }
        } else {
          const res = await executeGitHubAction(token, entry.payload);
          setGithubActionState(actionKey, { status: "done", result: res });
        }
      } catch (err) {
        const errMsg =
          err instanceof Error ? err.message : "Wystąpił błąd podczas automatycznej akcji GitHub.";
        setGithubActionState(actionKey, { status: "error", error: errMsg });
        if (err instanceof GitHubHttpError && (err.status === 401 || err.status === 403)) {
          authError = true;
          break;
        }
        if (action === "read_file") {
          readErrors.push(`${entry.payload.path || "plik"}: ${errMsg}`);
        }
      }
    }

    if (anyRepoMutated) {
      refreshRepoTree();
    }

    return { hadReadFile, readAttachments, readErrors, authError };
  };

  const readyModelsRef = useRef(readyModels);
  readyModelsRef.current = readyModels;

  /** Po pierwszej odpowiedzi nadaje rozmowie zwięzły tytuł (najtańszym dostępnym modelem). Błędy ignorujemy. */
  const maybeAutoTitle = async (threadId: string, reply: string) => {
    try {
      const thread = activeThreadRef.current;
      if (!thread || thread.id !== threadId) return;
      const userMsgs = thread.messages.filter((m) => m.kind === "user");
      if (userMsgs.length !== 1) return;
      const userText = userMsgs[0].content.trim();
      if (!userText) return;
      const autoTitle = userText.slice(0, 42) + (userText.length > 42 ? "…" : "");
      if (thread.title !== autoTitle) return;
      const candidates = readyModelsRef.current
        .filter((m) => m.provider !== "gemini" && !brokenModelIds?.has(m.id))
        .sort((a, b) => {
          const pa = a.isFree || a.provider === "ollama" ? 0 : (a.inputPer1MUsd ?? 99) + 1;
          const pb = b.isFree || b.provider === "ollama" ? 0 : (b.inputPer1MUsd ?? 99) + 1;
          return pa - pb;
        });
      const model = candidates[0];
      if (!model) return;
      let title = "";
      await streamDirect({
        provider: model.provider,
        modelId: model.id,
        history: [{ role: "user", content: `Napisz tytuł rozmowy (3–6 słów, po polsku, bez cudzysłowów i kropki na końcu).\n\nPytanie: ${userText.slice(0, 500)}\n\nOdpowiedź: ${reply.slice(0, 500)}` }],
        systemPrompt: "Odpowiadasz wyłącznie samym tytułem, bez komentarza.",
        apiKey: model.provider === "ollama" ? "" : keysRef.current[model.provider] ?? "",
        signal: AbortSignal.timeout(15_000),
        acceptsImages: false,
        onDelta: (t) => { title += t; },
      });
      title = title.replace(/^["'„“«\s]+|["'”“»\s.]+$/g, "").replace(/\s+/g, " ").slice(0, 60);
      if (title.length < 3) return;
      const latest = activeThreadRef.current;
      if (!latest || latest.id !== threadId || latest.title !== autoTitle) return;
      setThreads((prev) => prev.map((t) => (t.id === threadId && t.title === autoTitle ? { ...t, title } : t)));
      window.setTimeout(() => syncThreadAfterTurn(threadId), 50);
    } catch {
      // tytuł automatyczny jest dodatkiem — zostaje tytuł z pierwszej wiadomości
    }
  };

  const executeSingleResponse = async ({
    threadId,
    assistantMsgId,
    historyForApi,
    forcedModelId,
    forcedSwitchMode,
    removedMessageIds = [],
    autoRound = 0,
    existingController,
  }: {
    threadId: string;
    assistantMsgId: string;
    historyForApi: ApiHistoryItem[];
    forcedModelId?: string | null;
    forcedSwitchMode?: SwitchMode;
    removedMessageIds?: string[];
    autoRound?: number;
    existingController?: AbortController;
  }) => {
    let titleReply = "";
    const controller = existingController ?? new AbortController();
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

      let turnSucceededReply = "";
      let continuedByGithub = false;
      let turnSucceededModelName: string | undefined;
      let turnSucceededProvider: ModelConfig["provider"] | undefined;
      let turnWasAborted = false;

      await runCascade({
        list: modelsRef.current,
        keys: keysRef.current,
        serverGeminiReady,
        brokenModelIds,
        switchMode: forcedSwitchMode ?? switchModeRef.current,
        selectedModelId: forcedModelId !== undefined ? forcedModelId : selectedModelIdRef.current,
        history: historyForApi,
        systemPrompt: buildEffectiveSystemPrompt(systemPromptRef.current),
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
          turnSucceededReply = reply;
          titleReply = reply;
          turnSucceededModelName = model.name;
          turnSucceededProvider = model.provider;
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
          turnWasAborted = true;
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
          modelsRef.current = updatedList;
          setModels(updatedList);
        },
      });

      if (
        !controller.signal.aborted &&
        !turnWasAborted &&
        turnSucceededReply &&
        githubAutoApproveRef.current &&
        getStoredGitHubToken()
      ) {
        const actions = extractGitHubActions(turnSucceededReply);
        if (actions.length > 0) {
          const outcome = await runAutoGitHubActionsForReply({
            messageId: assistantMsgId,
            actions,
            signal: controller.signal,
          });

          if (
            !controller.signal.aborted &&
            !outcome.authError &&
            outcome.hadReadFile &&
            autoRound < MAX_AUTO_GITHUB_ROUNDS &&
            (outcome.readAttachments.length > 0 || outcome.readErrors.length > 0)
          ) {
            const filesSummary = outcome.readAttachments.map((a) => `\`${a.name}\``).join(", ");
            const errSuffix =
              outcome.readErrors.length > 0
                ? ` Błędy odczytu: ${outcome.readErrors.join("; ")}.`
                : "";
            const followUpContent =
              outcome.readAttachments.length > 0
                ? `Automatycznie wczytano z GitHuba: ${filesSummary}.${errSuffix} Kontynuuj realizację zadania bez pytania o pozwolenie.`
                : `Automatyczny odczyt z GitHuba nie powiódł się (${outcome.readErrors.join("; ")}). Jeśli plik jeszcze nie istnieje, utwórz go bezpośrednio blokiem commit/create_file lub kontynuuj bez pytania o pozwolenie.`;

            const followUpUserMsg: ChatMessage = {
              id: makeId(),
              kind: "user",
              content: followUpContent,
              ...(outcome.readAttachments.length > 0
                ? { attachments: outcome.readAttachments }
                : {}),
            };
            const nextAssistantMsgId = makeId();
            const nextStartedAt = Date.now();
            setNowTick(nextStartedAt);
            const nextAssistantPlaceholder: ChatMessage = {
              id: nextAssistantMsgId,
              kind: "assistant",
              content: "",
              streaming: true,
              streamingModelName: turnSucceededModelName,
              streamingProvider: turnSucceededProvider,
              streamingStartedAt: nextStartedAt,
            };

            updateThreadMessages(threadId, (prev) => [
              ...prev,
              followUpUserMsg,
              nextAssistantPlaceholder,
            ]);

            const nextHistory: ApiHistoryItem[] = [
              ...historyForApi,
              { role: "assistant", content: turnSucceededReply },
              {
                role: "user",
                content: followUpContent,
                attachments: outcome.readAttachments,
              },
            ];

            continuedByGithub = true;
            await executeSingleResponse({
              threadId,
              assistantMsgId: nextAssistantMsgId,
              historyForApi: nextHistory,
              forcedModelId,
              forcedSwitchMode,
              removedMessageIds,
              autoRound: autoRound + 1,
              existingController: controller,
            });
          }
        }
      }

      // Tryb agenta: narzędzia wywołane przez model (web_search, calc, now) — wykonujemy i odsyłamy wyniki.
      if (
        !continuedByGithub &&
        !controller.signal.aborted &&
        !turnWasAborted &&
        turnSucceededReply &&
        isAgentMode() &&
        autoRound < MAX_TOOL_ROUNDS
      ) {
        const toolCalls = parseToolCalls(turnSucceededReply);
        if (toolCalls.length > 0) {
          const results = [];
          for (const call of toolCalls) results.push({ call, output: await runTool(call, controller.signal) });
          if (!controller.signal.aborted) {
            const followUpContent = formatToolResults(results);
            const nextAssistantMsgId = makeId();
            const nextStartedAt = Date.now();
            setNowTick(nextStartedAt);
            updateThreadMessages(threadId, (prev) => [
              ...prev,
              { id: makeId(), kind: "user", content: followUpContent },
              {
                id: nextAssistantMsgId,
                kind: "assistant",
                content: "",
                streaming: true,
                streamingModelName: turnSucceededModelName,
                streamingProvider: turnSucceededProvider,
                streamingStartedAt: nextStartedAt,
              },
            ]);
            continuedByGithub = true;
            await executeSingleResponse({
              threadId,
              assistantMsgId: nextAssistantMsgId,
              historyForApi: [
                ...historyForApi,
                { role: "assistant", content: turnSucceededReply },
                { role: "user", content: followUpContent },
              ],
              forcedModelId,
              forcedSwitchMode,
              removedMessageIds,
              autoRound: autoRound + 1,
              existingController: controller,
            });
          }
        }
      }

      // Tryb agenta: uruchom testy z odpowiedzi i odeślij modelowi błędy (do kilku rund).
      if (
        !continuedByGithub &&
        !controller.signal.aborted &&
        !turnWasAborted &&
        turnSucceededReply &&
        isAgentMode() &&
        autoRound < MAX_AGENT_TEST_ROUNDS
      ) {
        const testBlock = extractCodeBlocks(turnSucceededReply).find((b) => isTestCode(b.lang, b.code));
        if (testBlock) {
          const report = await runTestsOnce(testBlock.lang, testBlock.code, controller.signal);
          if (report && !controller.signal.aborted && (report.failed > 0 || report.status === "error")) {
            const followUpContent = `Automatycznie uruchomiłem Twoje testy (runda ${autoRound + 1}/${MAX_AGENT_TEST_ROUNDS}):\n\n\`\`\`text\n${formatTestReport(report)}\n\`\`\`\n\nPopraw kod tak, aby testy przechodziły, i pokaż pełną poprawioną wersję razem z testami.`;
            const nextAssistantMsgId = makeId();
            const nextStartedAt = Date.now();
            setNowTick(nextStartedAt);
            updateThreadMessages(threadId, (prev) => [
              ...prev,
              { id: makeId(), kind: "user", content: followUpContent },
              {
                id: nextAssistantMsgId,
                kind: "assistant",
                content: "",
                streaming: true,
                streamingModelName: turnSucceededModelName,
                streamingProvider: turnSucceededProvider,
                streamingStartedAt: nextStartedAt,
              },
            ]);
            await executeSingleResponse({
              threadId,
              assistantMsgId: nextAssistantMsgId,
              historyForApi: [
                ...historyForApi,
                { role: "assistant", content: turnSucceededReply },
                { role: "user", content: followUpContent },
              ],
              forcedModelId,
              forcedSwitchMode,
              removedMessageIds,
              autoRound: autoRound + 1,
              existingController: controller,
            });
          }
        }
      }
    } finally {
      if (!existingController) {
        abortRef.current = null;
        setIsBusy(false);
        syncThreadAfterTurn(threadId, removedMessageIds);
        textareaRef.current?.focus();
        if (titleReply) void maybeAutoTitle(threadId, titleReply);
      }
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
              systemPrompt: buildEffectiveSystemPrompt(systemPromptRef.current, true),
              keys: keysRef.current,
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
    // Poprzednia odpowiedź zostaje jako wariant — można do niej wrócić strzałkami pod odpowiedzią.
    const previous = activeThread.messages[msgIdx];
    pushVariant(assistantMsgId, { content: previous.content, meta: previous.meta });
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
    if (entry && targetMsg?.comparisons) {
      recordComparisonPick(msgId, targetMsg.comparisons.filter((c) => !c.error).map((c) => c.modelName), entry.modelName);
    }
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

  /** Komenda /obraz: generuje obraz (OpenAI) i dodaje go do rozmowy jako odpowiedź asystenta. */
  const generateImageMessage = async (rawPrompt: string) => {
    const text = rawPrompt.trim();
    if (isBusy || !text) return;
    const apiKey = keysRef.current.openai;
    if (!apiKey) {
      setAttachmentNotice("Generowanie obrazów wymaga klucza OpenAI.");
      openAccountSettings("keys");
      return;
    }
    const targetThreadId = activeThreadId ?? makeId();
    const userMsg: ChatMessage = { id: makeId(), kind: "user", content: `/obraz ${text}` };
    const assistantId = makeId();
    const startedAt = Date.now();
    setNowTick(startedAt);
    const placeholder: ChatMessage = { id: assistantId, kind: "assistant", content: "", streaming: true, streamingModelName: "Obraz (OpenAI)", streamingProvider: "openai", streamingStartedAt: startedAt };
    if (!activeThreadId) {
      const title = `Obraz: ${text}`.slice(0, 42);
      setThreads((prev) => [{ id: targetThreadId, title, groupId: "", updatedAt: Date.now(), messagesLoaded: true, messages: [userMsg, placeholder] }, ...prev]);
      setActiveThreadId(targetThreadId);
    } else {
      updateThreadMessages(targetThreadId, (prev) => [...prev, userMsg, placeholder]);
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setIsBusy(true);
    try {
      const img = await generateImage(apiKey, text, controller.signal);
      updateThreadMessages(targetThreadId, (prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? { ...m, streaming: false, content: `Obraz wygenerowany (${img.model}).`, attachments: [{ id: makeId(), name: `${text.slice(0, 40)}.jpg`, mimeType: "image/jpeg", kind: "image" as const, size: img.dataUrl.length, dataUrl: img.dataUrl }] }
            : m
        )
      );
    } catch (err) {
      const aborted = controller.signal.aborted;
      updateThreadMessages(targetThreadId, (prev) =>
        prev.map((m) => (m.id === assistantId ? { ...m, streaming: false, content: aborted ? "Przerwano." : err instanceof Error ? err.message : "Nie udało się wygenerować obrazu." } : m))
      );
    } finally {
      abortRef.current = null;
      setIsBusy(false);
      window.setTimeout(() => syncThreadAfterTurn(targetThreadId), 50);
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
    generateImageMessage,
    handleToggleCompareModel,
    handleSubmit,
    handleKeyDown,
  };
}
