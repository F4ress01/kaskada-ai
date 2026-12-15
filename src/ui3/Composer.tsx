import { useMemo, useRef, useState, type ChangeEvent } from "react";
import { ArrowUp, FileText, Github, Paperclip, Plus, Scale, SlidersHorizontal, Square, X, Zap } from "lucide-react";
import type { AppController } from "../hooks/useAppController";
import { getFileContent, getStoredGitHubToken } from "../services/githubService";
import { formatBytes } from "../utils/attachments";
import { estimateThreadContextTokens, formatContextTokensLabel } from "../utils/chat";
import { saveActiveGithubRepo, saveSystemPrompt } from "../utils/storage";
import { BrokenBadge, FreeBadge, PaidBadge } from "./Bits";
import { ModelPicker } from "./ModelPicker";
import { useDismiss } from "./useDismiss";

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
    addRepoFileAttachment, setGithubModalOpen, handleFilesAdded, handlePaste, handleDrop, sendText, handleKeyDown,
  } = app;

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
        onSubmit={(e) => { e.preventDefault(); void sendText(prompt); }}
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

        <textarea
          ref={textareaRef}
          className="k-input"
          rows={1}
          value={prompt}
          placeholder={placeholder}
          onKeyDown={handleKeyDown}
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
              className={`k-icon-btn ${systemPrompt.trim() || compareMode ? "is-on" : ""}`}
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
              </div>
            )}
          </div>

          <div className="k-spacer" />
          {contextTokens > 8000 && <span className="k-ctx">{formatContextTokensLabel(contextTokens)}</span>}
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
