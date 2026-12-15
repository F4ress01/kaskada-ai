import { useEffect, useMemo, useRef } from "react";
import { QUICK_FAMILIES } from "../../data/models";
import {
ArrowUp,
Check,
ChevronDown,
Columns2,FileText,Paperclip,Search,
SlidersHorizontal,
Square,X,
Github
} from "lucide-react";
import {
getFileContent,
getStoredGitHubToken
} from "../../services/githubService";
import { CascadePopover } from "../CascadePopover";
import { createCustomModel,swapModels } from "../../utils/models";
import { monthKey } from "../../utils/usage";
import {
isModelReady
} from "../../services/cascade";
import { formatBytes } from "../../utils/attachments";
import { estimateThreadContextTokens, formatContextTokensLabel } from "../../utils/chat";
import {
saveActiveGithubRepo,
saveSystemPrompt
} from "../../utils/storage";
import type { AppController } from "../../hooks/useAppController";


export function Composer({ app }: { app: AppController }) {
  const { addRepoFileAttachment, setAttachmentNotice, attachmentNotice, modelMenuOpen, setModelMenuOpen, systemPromptOpen, setSystemPromptOpen, presetTitleDraft, setPresetTitleDraft, setGithubModalOpen, githubAutoApprove, setGithubAutoApprove, selectedGithubRepo, setSelectedGithubRepo, repoFilesList, setRepoFilesList, repoFilesPickerOpen, setRepoFilesPickerOpen, repoFilesFilter, setRepoFilesFilter, loadingRepoFile, setLoadingRepoFile, compareMode, setCompareMode, compareModelIds, pendingAttachments, setPendingAttachments, isDraggingOver, setIsDraggingOver, usage, keys, serverGeminiReady, modelIssues, brokenModelIds, models, setModels, switchMode, setSwitchMode, systemPrompt, setSystemPrompt, messages, prompt, setPrompt, isBusy, abortRef, textareaRef, fileInputRef, readyModels, currentModel, allPresets, scheduleCloudPrefSync, openAccountSettings, handleSavePreset, handleDeletePreset, handleApplyPreset, handleSelectModel, handleQuickFamilySwitch, handleUnlockModel, handleFetchModels, handleFilesAdded, handlePaste, handleDrop, handleToggleCompareModel, handleSubmit, handleKeyDown } = app;
  const composerWrapRef = useRef<HTMLDivElement | null>(null);

  const contextTokens = useMemo(
    () =>
      estimateThreadContextTokens({
        messages,
        systemPrompt,
        pendingAttachments,
        promptDraft: prompt,
      }),
    [messages, systemPrompt, pendingAttachments, prompt]
  );

  useEffect(() => {
    if (!modelMenuOpen && !systemPromptOpen && !repoFilesPickerOpen) return;

    const handleKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setModelMenuOpen(false);
        setSystemPromptOpen(false);
        setRepoFilesPickerOpen(false);
      }
    };

    const handleOutside = (e: MouseEvent) => {
      if (composerWrapRef.current && !composerWrapRef.current.contains(e.target as Node)) {
        setModelMenuOpen(false);
        setSystemPromptOpen(false);
        setRepoFilesPickerOpen(false);
      }
    };

    window.addEventListener("keydown", handleKey);
    document.addEventListener("mousedown", handleOutside);
    return () => {
      window.removeEventListener("keydown", handleKey);
      document.removeEventListener("mousedown", handleOutside);
    };
  }, [modelMenuOpen, systemPromptOpen, repoFilesPickerOpen, setModelMenuOpen, setSystemPromptOpen, setRepoFilesPickerOpen]);

  return (
    <div className="composer-wrap" ref={composerWrapRef}>
      <CascadePopover
        open={modelMenuOpen && !isBusy}
        disabled={isBusy}
        models={models}
        keys={keys}
        serverGeminiReady={serverGeminiReady}
        modelIssues={modelIssues}
        brokenModelIds={brokenModelIds}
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
        onMove={(a, b) => setModels((prev) => swapModels(prev, a, b))}
        onFetchModels={handleFetchModels}
        onAddModel={({ provider, id }) =>
          setModels((prev) =>
            prev.some((m) => m.id === id) ? prev : [...prev, createCustomModel(provider, id)]
          )
        }
        onRemoveModel={(id) => setModels((prev) => prev.filter((m) => m.id !== id))}
        monthUsage={usage[monthKey()]}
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

      {attachmentNotice && (
        <div role="status" className="compare-empty-hint">
          {attachmentNotice}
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
          <div className="composer-repo-strip font-mono">
            <div className="composer-repo-info">
              <Github size={12} className="shrink-0" />
              <button
                type="button"
                onClick={() => setGithubModalOpen(true)}
                className="composer-repo-name"
                title="Kliknij, aby zmienić lub zarządzać plikami w tym repozytorium"
              >
                {selectedGithubRepo}
              </button>
              {repoFilesList.length > 0 && (
                <span className="composer-repo-count">
                  {repoFilesList.length} plików
                </span>
              )}
            </div>
            <div className="composer-repo-actions">
              {repoFilesList.length > 0 && (
                <button
                  type="button"
                  onClick={() => setRepoFilesPickerOpen((v) => !v)}
                  className="composer-repo-attach-btn"
                  title="Wybierz plik z repozytorium, aby załączyć jego zawartość do czatu"
                >
                  {loadingRepoFile ? "Wczytywanie..." : "Plik z repo"}
                </button>
              )}
              <button
                type="button"
                onClick={() => setGithubAutoApprove(!githubAutoApprove)}
                className={`composer-repo-attach-btn ${githubAutoApprove ? "is-lit" : ""}`}
                title="Gdy włączone, AI nie pyta o pozwolenie przy odczycie, tworzeniu i edycji plików na GitHubie"
              >
                {githubAutoApprove ? "Auto: Wł." : "Auto: Wył."}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedGithubRepo("");
                  saveActiveGithubRepo("");
                  setRepoFilesList([]);
                }}
                className="composer-repo-clear-btn"
                title="Odłącz repozytorium od czatu"
                aria-label="Odłącz repozytorium od czatu"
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
                        const problem = addRepoFileAttachment(file, res.content);
                        if (problem) setAttachmentNotice(problem);
                        setRepoFilesPickerOpen(false);
                        setRepoFilesFilter("");
                      } catch (err) {
                        setAttachmentNotice(
                          err instanceof Error
                            ? err.message
                            : `Nie udało się pobrać pliku "${file}" z GitHub.`
                        );
                      } finally {
                        setLoadingRepoFile(false);
                      }
                    }}
                    className="w-full text-left px-2.5 py-1 rounded gh-surface-hover text-xs font-mono text-[var(--text-muted)] hover:text-[var(--text)] truncate transition flex items-center gap-1.5"
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0 gh-text-info" />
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
              title="Instrukcja systemowa i szablony"
              aria-label="Instrukcja systemowa i szablony"
            >
              <SlidersHorizontal size={13} />
              <span className="tool-btn-label">Instrukcja</span>
            </button>

            <button
              type="button"
              className={`tool-btn ${pendingAttachments.length > 0 ? "is-lit" : ""}`}
              onClick={() => fileInputRef.current?.click()}
              title="Załącz obraz lub plik tekstowy/kod"
              aria-label="Załącz obraz lub plik"
            >
              <Paperclip size={13} />
              <span className="tool-btn-label">Załącz</span>
              {pendingAttachments.length > 0 && (
                <span className="tool-btn-count font-mono tabular-nums">
                  {pendingAttachments.length}
                </span>
              )}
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
              aria-label="Menedżer GitHub"
            >
              <Github size={13} />
              <span className="tool-btn-label max-w-[110px] truncate">
                {selectedGithubRepo ? selectedGithubRepo.split("/").pop() : "GitHub"}
              </span>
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
              aria-label="Porównaj odpowiedzi modeli"
            >
              <Columns2 size={13} />
              <span className="tool-btn-label">Porównaj</span>
            </button>
          </div>

          <div className="composer-right">
            {contextTokens > 0 && (
              <span
                className="composer-context-meta font-mono"
                title="Szacowany rozmiar aktywnego kontekstu rozmowy (instrukcja + historia + załączniki)"
              >
                {formatContextTokensLabel(contextTokens)}
              </span>
            )}
            {!compareMode && (
              <>
                <div className="family-switcher" role="group" aria-label="Szybki wybór rodziny modeli">
                  {QUICK_FAMILIES.map((fam) => {
                    const isSelectedFamily = currentModel?.family === fam;
                    const hasReadyInFamily = models.some(
                      (m) => m.family === fam && isModelReady(m, keys, serverGeminiReady, brokenModelIds)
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
    </div>
  );
}
