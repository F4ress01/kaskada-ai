import { useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { ArrowUp, Bot, Brain, Globe, FileText, Github, Mic, Paperclip, Plus, Scale, SlidersHorizontal, Square, Wallet, X, Zap } from "lucide-react";
import type { AppController } from "../hooks/useAppController";
import { fetchPullRequestDiff, getFileContent, getStoredGitHubToken, parsePullRequestRef } from "../services/githubService";
import { formatBytes } from "../utils/attachments";
import { COMPACT_AT, contextWindowFor } from "../utils/contextWindow";
import { estimateThreadContextTokens, formatContextTokensLabel } from "../utils/chat";
import { saveActiveGithubRepo, saveSystemPrompt } from "../utils/storage";
import { BrokenBadge, FreeBadge, PaidBadge } from "./Bits";
import { ModelPicker } from "./ModelPicker";
import { useDismiss } from "./useDismiss";
import { openModelPicker, openSheet } from "./bus";
import { addMemory } from "../utils/memory";
import { expandTemplate, loadTemplates, removeTemplate, saveTemplate } from "../utils/templates";
import { isAgentMode, setAgentMode } from "../utils/agent";
import { isWebSearchOn, providerSupportsWebSearch, setWebSearchOn } from "../utils/webSearch";
import { canDictate, startDictation, type Dictation } from "../utils/speech";

const ACCEPT =
  "image/png,image/jpeg,image/webp,image/gif,.txt,.md,.markdown,.ts,.tsx,.js,.jsx,.py,.json,.csv,.html,.css,.sql,.yml,.yaml,.xml,.log";

export function Composer({ app }: { app: AppController }) {
  const {
    prompt, setPrompt, isBusy, abortRef, textareaRef, fileInputRef, messages, systemPrompt, setSystemPrompt,
    pendingAttachments, setPendingAttachments, isDraggingOver, setIsDraggingOver, attachmentNotice, setAttachmentNotice,
    compareMode, setCompareMode, compareModelIds, readyModels, modelIssues, handleToggleCompareModel, currentModel,
    systemPromptOpen, setSystemPromptOpen, allPresets, presetTitleDraft, setPresetTitleDraft,
    handleApplyPreset, handleSavePreset, handleDeletePreset, scheduleCloudPrefSync,
    githubConnected, githubAutoApprove, setGithubAutoApprove,
    selectedGithubRepo, setSelectedGithubRepo, repoFilesList, setRepoFilesList, repoFilesPickerOpen,
    setRepoFilesPickerOpen, repoFilesFilter, setRepoFilesFilter, loadingRepoFile, setLoadingRepoFile,
    addRepoFileAttachment, setGithubModalOpen, generateImageMessage, handleFilesAdded, handlePaste, handleDrop, sendText, handleKeyDown,
    handleNewChat, handleExportMarkdown, showToast,
  } = app;

  // ---- Polecenia „/” ----
  const [templates, setTemplates] = useState(loadTemplates);
  useEffect(() => {
    const on = () => setTemplates(loadTemplates());
    window.addEventListener("kaskada:extras-changed", on);
    return () => window.removeEventListener("kaskada:extras-changed", on);
  }, []);
  interface SlashCommand { name: string; hint: string; run: (arg: string) => void | "keep" }
  const commands: SlashCommand[] = [
    { name: "nowa", hint: "Nowa rozmowa", run: () => handleNewChat() },
    { name: "model", hint: "Wybierz model", run: () => openModelPicker() },
    { name: "instrukcja", hint: "Instrukcja dla modelu", run: () => setSystemPromptOpen(true) },
    { name: "porównaj", hint: "Tryb porównania modeli", run: () => setCompareMode(!compareMode) },
    { name: "pamiętaj", hint: "Zapisz fakt w pamięci", run: (arg) => { if (arg.trim()) { addMemory(arg); showToast("Zapisano w pamięci", "success"); } else openSheet("memory"); } },
    { name: "pamięć", hint: "Pokaż pamięć", run: () => openSheet("memory") },
    { name: "koszty", hint: "Koszty i zużycie", run: () => openSheet("usage") },
    {
      name: "pr",
      hint: "Przegląd Pull Requesta (wklej link)",
      run: (arg) => {
        const ref = parsePullRequestRef(arg);
        if (!ref) { setAttachmentNotice("Użyj: /pr https://github.com/właściciel/repo/pull/12"); return; }
        void (async () => {
          try {
            setAttachmentNotice(`Pobieram PR #${ref.number}…`);
            const pr = await fetchPullRequestDiff(ref.owner, ref.repo, ref.number, getStoredGitHubToken());
            setAttachmentNotice("");
            const att = {
              id: `pr-${ref.owner}-${ref.repo}-${ref.number}`,
              name: `${ref.repo}-pr-${ref.number}.diff`,
              mimeType: "text/x-diff",
              kind: "text" as const,
              size: pr.diff.length,
              textContent: `Pull Request ${ref.owner}/${ref.repo}#${ref.number}: ${pr.title}\nAutor: ${pr.author}, ${pr.head} → ${pr.base}, plików: ${pr.changedFiles}, +${pr.additions} −${pr.deletions}\n\nOpis:\n${pr.body || "(brak)"}\n\n${pr.diff}`,
            };
            void sendText(
              `Zrób przegląd tego Pull Requesta (${pr.title}). Podaj: 1) krótkie streszczenie zmian, 2) błędy i ryzyka z odwołaniem do pliku, 3) uwagi o jakości i testach, 4) co poprawić przed scaleniem.${pr.truncated ? " Uwaga: diff został ucięty." : ""}`,
              [att]
            );
          } catch (err) {
            setAttachmentNotice(err instanceof Error ? err.message : "Nie udało się pobrać PR.");
          }
        })();
      },
    },
    { name: "obraz", hint: "Wygeneruj obraz (OpenAI): /obraz opis", run: (arg) => { if (arg.trim()) void generateImageMessage(arg); else setAttachmentNotice("Użyj: /obraz opis obrazu"); } },
    { name: "eksport", hint: "Eksportuj rozmowę (.md)", run: () => void handleExportMarkdown() },
    {
      name: "szablon",
      hint: "Zapisz komendę: /szablon nazwa treść ({{tekst}} = argument)",
      run: (arg) => {
        const m = /^(\S+)\s+([\s\S]+)$/.exec(arg.trim());
        const err = m ? saveTemplate(m[1], m[2]) : "Użyj: /szablon nazwa treść szablonu";
        if (err) { setAttachmentNotice(err); return "keep"; }
        setTemplates(loadTemplates());
        showToast(`Zapisano komendę /${m![1].toLowerCase()}`, "success");
      },
    },
    {
      name: "usuńszablon",
      hint: "Usuń własną komendę: /usuńszablon nazwa",
      run: (arg) => {
        if (removeTemplate(arg)) { setTemplates(loadTemplates()); showToast("Usunięto komendę", "success"); }
        else setAttachmentNotice("Nie ma takiej własnej komendy.");
      },
    },
    ...templates.map<SlashCommand>((t) => ({
      name: t.name,
      hint: t.text.replace(/\s+/g, " ").slice(0, 48),
      run: (arg) => {
        setPrompt(expandTemplate(t.text, arg));
        window.setTimeout(() => textareaRef.current?.focus(), 0);
        return "keep";
      },
    })),
  ];
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashHidden, setSlashHidden] = useState(false);
  const slashMatch = /^\/([\p{L}\p{N}_-]*)$/u.exec(prompt);
  const slashItems = slashMatch && !slashHidden ? commands.filter((c) => c.name.startsWith(slashMatch[1].toLowerCase())) : [];
  useEffect(() => { setSlashIndex(0); setSlashHidden(false); }, [prompt.startsWith("/") ? prompt : ""]);

  const NEEDS_ARG = ["obraz", "pr", "szablon", "usuńszablon"];
  const pickSlash = (c: SlashCommand, viaTab: boolean) => {
    if (NEEDS_ARG.includes(c.name) || (c.name === "pamiętaj" && viaTab)) { setPrompt(`/${c.name} `); textareaRef.current?.focus(); return; }
    if (c.run("") !== "keep") setPrompt("");
  };

  const runCommandText = (text: string): boolean => {
    const m = /^\/([\p{L}\p{N}_-]+)(?:\s+([\s\S]*))?$/u.exec(text.trim());
    if (!m) return false;
    const cmd = commands.find((c) => c.name === m[1].toLowerCase());
    if (!cmd) return false;
    const keep = cmd.run(m[2] ?? "") === "keep";
    if (!keep) {
      setPrompt("");
      if (textareaRef.current) textareaRef.current.style.height = "auto";
    }
    return true;
  };

  const [webSearch, setWebSearch] = useState(isWebSearchOn);
  const [agent, setAgent] = useState(isAgentMode);
  useEffect(() => {
    const onSend = (e: Event) => { const t = (e as CustomEvent<string>).detail; if (typeof t === "string" && t.trim()) void sendText(t); };
    window.addEventListener("kaskada:send", onSend);
    return () => window.removeEventListener("kaskada:send", onSend);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendText]);
  const webSupported = providerSupportsWebSearch(currentModel?.provider);

  // ---- Dyktowanie ----
  const [dictating, setDictating] = useState(false);
  const dictRef = useRef<Dictation | null>(null);
  const promptRef = useRef(prompt);
  promptRef.current = prompt;
  useEffect(() => () => dictRef.current?.stop(), []);
  const toggleDictation = () => {
    if (dictRef.current) { dictRef.current.stop(); return; }
    const d = startDictation(
      (finalText) => {
        if (!finalText) return;
        const cur = promptRef.current;
        setPrompt(`${cur}${cur && !/\s$/.test(cur) ? " " : ""}${finalText.trim()}`);
      },
      (err) => {
        dictRef.current = null;
        setDictating(false);
        if (err) setAttachmentNotice(err === "not-allowed" ? "Przeglądarka nie ma dostępu do mikrofonu." : `Dyktowanie przerwane (${err}).`);
      }
    );
    if (!d) { setAttachmentNotice("Ta przeglądarka nie obsługuje dyktowania."); return; }
    dictRef.current = d;
    setDictating(true);
  };

  const [plusOpen, setPlusOpen] = useState(false);
  const plusRef = useRef<HTMLDivElement | null>(null);
  useDismiss(plusRef, plusOpen, () => setPlusOpen(false));
  const formRef = useRef<HTMLDivElement | null>(null);
  useDismiss(formRef, systemPromptOpen, () => setSystemPromptOpen(false));
  const repoRef = useRef<HTMLDivElement | null>(null);
  useDismiss(repoRef, repoFilesPickerOpen, () => setRepoFilesPickerOpen(false));

  const contextTokens = useMemo(
    () => estimateThreadContextTokens({ messages, systemPrompt, pendingAttachments, promptDraft: prompt }),
    [messages, systemPrompt, pendingAttachments, prompt]
  );

  const pickRepoFile = async (file: string) => {
    const token = getStoredGitHubToken();
    const parts = selectedGithubRepo.split("/");
    if (!token || parts.length !== 2) return;
    setLoadingRepoFile(true);
    try {
      const res = await getFileContent(token, parts[0], parts[1], file);
      const problem = addRepoFileAttachment(file, res.content);
      setAttachmentNotice(problem ?? "");
      setRepoFilesPickerOpen(false);
      setRepoFilesFilter("");
    } catch (err) {
      setAttachmentNotice(err instanceof Error ? err.message : `Nie udało się pobrać pliku „${file}”.`);
    } finally {
      setLoadingRepoFile(false);
    }
  };

  const canSend = prompt.trim().length > 0 || pendingAttachments.length > 0;
  const placeholder = compareMode
    ? "Napisz pytanie, a zadam je kilku modelom naraz…"
    : currentModel
      ? "Napisz wiadomość…"
      : "Dodaj klucz API, aby zacząć";

  return (
    <div className="k-composer" ref={formRef}>
      {attachmentNotice && (
        <div className="k-note" role="status">
          {attachmentNotice}
          <button type="button" className="k-icon" aria-label="Zamknij" onClick={() => setAttachmentNotice("")}>
            <X size={13} />
          </button>
        </div>
      )}

      {compareMode && (
        <div className="k-compare-bar">
          <span>Porównanie · wybierz do 3 modeli ({compareModelIds.length}/3)</span>
          <div className="k-compare-list">
            {readyModels.length < 2 && <em>Potrzebujesz co najmniej dwóch modeli z kluczem API.</em>}
            {readyModels.map((m) => (
              <button
                key={m.id}
                type="button"
                disabled={isBusy}
                className={`k-pill ${compareModelIds.includes(m.id) ? "is-on" : ""}`}
                onClick={() => handleToggleCompareModel(m.id)}
              >
                {m.name}
                <PaidBadge model={m} />
                <FreeBadge model={m} />
                <BrokenBadge reason={modelIssues[m.id]} />
              </button>
            ))}
          </div>
        </div>
      )}

      {systemPromptOpen && (
        <div className="k-sheet">
          <div className="k-sheet-head">
            <strong>Instrukcja dla modelu</strong>
            <button type="button" className="k-icon" aria-label="Zamknij" onClick={() => setSystemPromptOpen(false)}>
              <X size={14} />
            </button>
          </div>
          <div className="k-pills">
            {allPresets.map((p) => (
              <span key={p.id} className="k-pill-wrap">
                <button
                  type="button"
                  className={`k-pill ${systemPrompt.trim() === p.prompt.trim() ? "is-on" : ""}`}
                  title={p.prompt}
                  onClick={() => handleApplyPreset(p)}
                >
                  {p.title}
                </button>
                {!p.isBuiltIn && (
                  <button type="button" className="k-pill-x" aria-label={`Usuń szablon ${p.title}`} onClick={() => handleDeletePreset(p.id)}>
                    <X size={11} />
                  </button>
                )}
              </span>
            ))}
          </div>
          <textarea
            rows={3}
            value={systemPrompt}
            placeholder="Np. Odpowiadaj zwięźle i po polsku."
            onChange={(e) => {
              setSystemPrompt(e.target.value);
              saveSystemPrompt(e.target.value);
              scheduleCloudPrefSync({ systemPrompt: e.target.value });
            }}
          />
          <div className="k-sheet-save">
            <input
              value={presetTitleDraft}
              onChange={(e) => setPresetTitleDraft(e.target.value)}
              placeholder="Zapisz jako szablon…"
            />
            <button type="button" className="k-btn" disabled={!presetTitleDraft.trim() || !systemPrompt.trim()} onClick={handleSavePreset}>
              Zapisz
            </button>
          </div>
        </div>
      )}

      <form
        className={`k-box ${isDraggingOver ? "is-drag" : ""}`}
        onSubmit={(e) => { e.preventDefault(); if (runCommandText(prompt)) return; void sendText(prompt); }}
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
          accept={ACCEPT}
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            if (e.target.files?.length) void handleFilesAdded(e.target.files);
            e.target.value = "";
          }}
        />

        {(pendingAttachments.length > 0 || selectedGithubRepo) && (
          <div className="k-attach-row">
            {selectedGithubRepo && (
              <span className="k-file" ref={repoRef}>
                <Github size={13} />
                <button type="button" className="k-file-name" onClick={() => setGithubModalOpen(true)} title="Zmień repozytorium">
                  {selectedGithubRepo}
                </button>
                {repoFilesList.length > 0 && (
                  <button type="button" className="k-link" onClick={() => setRepoFilesPickerOpen(!repoFilesPickerOpen)}>
                    {loadingRepoFile ? "Wczytuję…" : "dodaj plik"}
                  </button>
                )}
                <button
                  type="button"
                  className="k-link"
                  onClick={() => setGithubAutoApprove(!githubAutoApprove)}
                  title="Gdy włączone, AI automatycznie odczytuje, tworzy i zapisuje pliki na GitHubie bez pytania o zgodę"
                >
                  {githubAutoApprove ? "auto: wł." : "auto: wył."}
                </button>
                <button
                  type="button"
                  className="k-icon"
                  aria-label="Odłącz repozytorium"
                  onClick={() => {
                    setSelectedGithubRepo("");
                    setRepoFilesList([]);
                    saveActiveGithubRepo("");
                  }}
                >
                  <X size={12} />
                </button>
                {repoFilesPickerOpen && repoFilesList.length > 0 && (
                  <div className="k-menu k-repo-menu">
                    <input
                      autoFocus
                      value={repoFilesFilter}
                      onChange={(e) => setRepoFilesFilter(e.target.value)}
                      placeholder="Szukaj pliku…"
                    />
                    <div className="k-repo-list">
                      {repoFilesList
                        .filter((f) => f.toLowerCase().includes(repoFilesFilter.toLowerCase()))
                        .slice(0, 40)
                        .map((f) => (
                          <button key={f} type="button" className="k-menu-item" onClick={() => void pickRepoFile(f)}>
                            <FileText size={13} /> <span className="k-ellipsis">{f}</span>
                          </button>
                        ))}
                    </div>
                  </div>
                )}
              </span>
            )}
            {pendingAttachments.map((att) => (
              <span key={att.id} className="k-file">
                {att.kind === "image" && att.dataUrl ? <img src={att.dataUrl} alt="" /> : <FileText size={13} />}
                <span className="k-file-name" title={att.name}>
                  {att.name}
                </span>
                <small>{formatBytes(att.size)}</small>
                <button
                  type="button"
                  className="k-icon"
                  aria-label={`Usuń załącznik ${att.name}`}
                  onClick={() => setPendingAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}

        {slashItems.length > 0 && (
          <div className="k-slash" role="listbox" aria-label="Polecenia">
            {slashItems.map((c, i) => (
              <button
                key={c.name}
                type="button"
                role="option"
                aria-selected={i === slashIndex}
                className={`k-slash-item ${i === slashIndex ? "is-active" : ""}`}
                onMouseDown={(e) => { e.preventDefault(); pickSlash(c, false); }}
              >
                <code>/{c.name}</code>
                <small>{c.hint}</small>
              </button>
            ))}
          </div>
        )}

        <textarea
          ref={textareaRef}
          className="k-input"
          rows={1}
          value={prompt}
          placeholder={placeholder}
          onKeyDown={(e: KeyboardEvent<HTMLTextAreaElement>) => {
            if (slashItems.length > 0) {
              if (e.key === "ArrowDown") { e.preventDefault(); setSlashIndex((i) => (i + 1) % slashItems.length); return; }
              if (e.key === "ArrowUp") { e.preventDefault(); setSlashIndex((i) => (i - 1 + slashItems.length) % slashItems.length); return; }
              if (e.key === "Escape") { e.preventDefault(); setSlashHidden(true); return; }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                pickSlash(slashItems[slashIndex], e.key === "Tab");
                return;
              }
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && prompt.startsWith("/") && runCommandText(prompt)) {
              e.preventDefault();
              return;
            }
            handleKeyDown(e);
          }}
          onPaste={handlePaste}
          onChange={(e) => {
            setPrompt(e.target.value);
            e.target.style.height = "auto";
            e.target.style.height = `${Math.min(220, e.target.scrollHeight)}px`;
          }}
        />

        <div className="k-bar">
          <div className="k-plus" ref={plusRef}>
            <button
              type="button"
              className={`k-icon-btn ${systemPrompt.trim() || compareMode || webSearch || agent ? "is-on" : ""}`}
              aria-label="Więcej opcji"
              aria-expanded={plusOpen}
              onClick={() => setPlusOpen((v) => !v)}
            >
              <Plus size={18} />
            </button>
            {plusOpen && (
              <div className="k-menu k-plus-menu" role="menu">
                <button
                  type="button"
                  className="k-menu-item"
                  onClick={() => {
                    setPlusOpen(false);
                    fileInputRef.current?.click();
                  }}
                >
                  <Paperclip size={15} /> Załącz plik lub obraz
                </button>
                <button
                  type="button"
                  className="k-menu-item"
                  onClick={() => {
                    setPlusOpen(false);
                    setSystemPromptOpen(!systemPromptOpen);
                  }}
                >
                  <SlidersHorizontal size={15} /> Instrukcja dla modelu
                  {systemPrompt.trim() && <span className="k-dot" />}
                </button>
                <button
                  type="button"
                  className="k-menu-item"
                  onClick={() => {
                    setPlusOpen(false);
                    setGithubModalOpen(true);
                  }}
                >
                  <Github size={15} /> Repozytorium GitHub
                </button>
                {(githubConnected || selectedGithubRepo) && (
                  <button
                    type="button"
                    className={`k-menu-item ${githubAutoApprove ? "is-on" : ""}`}
                    onClick={() => {
                      setPlusOpen(false);
                      setGithubAutoApprove(!githubAutoApprove);
                    }}
                  >
                    <Zap size={15} /> {githubAutoApprove ? "Auto-GitHub: Włączony" : "Auto-GitHub: Wyłączony"}
                    {githubAutoApprove && <span className="k-dot" />}
                  </button>
                )}
                <button
                  type="button"
                  className="k-menu-item"
                  disabled={isBusy}
                  onClick={() => {
                    setPlusOpen(false);
                    setCompareMode(!compareMode);
                  }}
                >
                  <Scale size={15} /> {compareMode ? "Wyłącz porównywanie" : "Porównaj modele"}
                </button>
                <button
                  type="button"
                  className={`k-menu-item ${webSearch ? "is-on" : ""}`}
                  title="Claude i OpenRouter: pełne wyszukiwanie. Inne modele: wyniki z Wikipedii i DuckDuckGo"
                  onClick={() => {
                    const next = !webSearch;
                    setWebSearch(next);
                    setWebSearchOn(next);
                    setPlusOpen(false);
                    if (next && !webSupported) setAttachmentNotice("Ten model nie ma własnego wyszukiwania — dołączę wyniki z Wikipedii i DuckDuckGo. Pełne wyszukiwanie w sieci mają modele Claude i OpenRouter.");
                  }}
                >
                  <Globe size={15} /> {webSearch ? "Szukanie w sieci: włączone" : "Szukaj w sieci"}
                  {webSearch && <span className="k-dot" />}
                </button>
                <button
                  type="button"
                  className={`k-menu-item ${agent ? "is-on" : ""}`}
                  title="Aplikacja sama uruchamia testy z odpowiedzi i odsyła błędy modelowi do poprawy (do 3 rund)"
                  onClick={() => { const next = !agent; setAgent(next); setAgentMode(next); setPlusOpen(false); }}
                >
                  <Bot size={15} /> {agent ? "Tryb agenta: włączony" : "Tryb agenta"}
                  {agent && <span className="k-dot" />}
                </button>
                <div className="k-menu-sep" />
                <button type="button" className="k-menu-item" onClick={() => { setPlusOpen(false); openSheet("memory"); }}>
                  <Brain size={15} /> Pamięć
                </button>
                <button type="button" className="k-menu-item" onClick={() => { setPlusOpen(false); openSheet("usage"); }}>
                  <Wallet size={15} /> Koszty i zużycie
                </button>
              </div>
            )}
          </div>

          <div className="k-spacer" />
          {contextTokens > 8000 && (() => {
            const win = contextWindowFor(currentModel);
            const ratio = contextTokens / win;
            return (
              <span className={`k-ctx ${ratio >= COMPACT_AT ? "is-warn" : ""}`} title={ratio >= COMPACT_AT ? "Starsza część rozmowy zostanie automatycznie streszczona przy wysyłaniu" : `Okno kontekstu modelu: ok. ${Math.round(win / 1000)} tys. tok`}>
                {formatContextTokensLabel(contextTokens)}{ratio >= 0.5 ? ` · ${Math.min(100, Math.round(ratio * 100))}%` : ""}
              </span>
            );
          })()}
          {canDictate() && (
            <button type="button" className={`k-icon-btn k-mic ${dictating ? "is-on" : ""}`} aria-label={dictating ? "Zakończ dyktowanie" : "Dyktuj"} title={dictating ? "Zakończ dyktowanie" : "Dyktuj"} aria-pressed={dictating} onClick={toggleDictation}>
              <Mic size={17} />
            </button>
          )}
          {!compareMode && <ModelPicker app={app} />}
          {isBusy ? (
            <button type="button" className="k-send is-stop" aria-label="Zatrzymaj" onClick={() => abortRef.current?.abort()}>
              <Square size={13} fill="currentColor" />
            </button>
          ) : (
            <button type="submit" className="k-send" aria-label="Wyślij" disabled={!canSend}>
              <ArrowUp size={17} />
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
