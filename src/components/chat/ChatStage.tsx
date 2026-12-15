import { useEffect, useState } from "react";
import { ArrowDown, Check, Copy, FileText, KeyRound, Pencil, RefreshCw, Trash2, X } from "lucide-react";
import { formatMessageTokens } from "../../utils/chat";
import { MarkdownContent } from "../MarkdownContent";
import { getProviderTone, ProviderLogo } from "../ProviderLogo";
import { isModelReady } from "../../services/cascade";
import type { ModelFamily } from "../../types";
import { formatDuration, formatMessageCostLabel } from "../../utils/cost";
import type { AppController } from "../../hooks/useAppController";
import { Composer } from "./Composer";

const STARTER_PROMPTS = [
  "Porównaj w tabeli React, Vue i Svelte pod kątem wydajności",
  "Napisz interaktywny konwerter jednostek w HTML z podglądem",
  "Wyjaśnij różnicę między async/await a Promises w TypeScript",
];

const PROVIDER_CARDS: Array<{
  family: ModelFamily;
  providerName: string;
  modelsHint: string;
}> = [
  { family: "GPT", providerName: "OpenAI", modelsHint: "GPT-6.2 Sol · GPT-6 Luna" },
  { family: "Claude", providerName: "Anthropic", modelsHint: "Claude Opus · Sonnet · Haiku 5.5" },
  { family: "Gemini", providerName: "Google", modelsHint: "Gemini 4 Hydrogen · Neon · Lite" },
];

export function ChatStage({ app }: { app: AppController }) {
  const {
    setGithubModalOpen,
    setViewMode,
    openAccountSettings,
    configuredProvidersCount,
    copiedMsgId,
    retryMenuMsgId,
    setRetryMenuMsgId,
    editingMsgId,
    setEditingMsgId,
    editingDraft,
    setEditingDraft,
    compareMode,
    keys,
    serverGeminiReady,
    brokenModelIds,
    models,
    activeThreadId,
    setActiveArtifact,
    isBusy,
    nowTick,
    loadingThreadMessagesId,
    chatEndRef,
    chatScrollRef,
    activeThread,
    messages,
    readyModels,
    currentModel,
    handleCopyMessage,
    handleQuickFamilySwitch,
    sendText,
    handleRetryWithModel,
    handleSaveEditedPrompt,
    handleSelectCompareWinner,
    handleDeleteMessage,
  } = app;

  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; alt: string } | null>(null);
  const [confirmDeleteMsgId, setConfirmDeleteMsgId] = useState<string | null>(null);

  useEffect(() => {
    if (!confirmDeleteMsgId) return;
    const timer = window.setTimeout(() => setConfirmDeleteMsgId(null), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteMsgId]);

  useEffect(() => {
    if (isBusy) setConfirmDeleteMsgId(null);
  }, [isBusy]);

  const updateScrollButton = () => {
    const el = chatScrollRef.current;
    if (!el) {
      setShowScrollBottom(false);
      return;
    }
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distanceFromBottom > 160);
  };

  useEffect(() => {
    updateScrollButton();
  }, [messages.length, activeThreadId]);

  useEffect(() => {
    if (!retryMenuMsgId && !lightboxImage) return;
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setRetryMenuMsgId(null);
        setLightboxImage(null);
      }
    };
    const handleMouseDown = (e: MouseEvent) => {
      if (!retryMenuMsgId) return;
      const target = e.target as HTMLElement | null;
      if (target && !target.closest(".retry-wrap")) {
        setRetryMenuMsgId(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleMouseDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleMouseDown);
    };
  }, [retryMenuMsgId, lightboxImage, setRetryMenuMsgId]);

  const scrollToBottom = () => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <>
      {activeThread !== null &&
      loadingThreadMessagesId !== null &&
      loadingThreadMessagesId === activeThreadId &&
      messages.length === 0 ? (
        <div className="welcome-stage" aria-busy="true" aria-label="Wczytywanie rozmowy">
          <div className="chat-skeleton-wrap">
            <div className="chat-skeleton-user">
              <div className="skeleton-bar w-64" />
            </div>
            <div className="chat-skeleton-assistant">
              <div className="skeleton-avatar" />
              <div className="chat-skeleton-lines">
                <div className="skeleton-bar w-full" />
                <div className="skeleton-bar w-5/6" />
                <div className="skeleton-bar w-2/3" />
              </div>
            </div>
            <div className="chat-skeleton-user">
              <div className="skeleton-bar w-44" />
            </div>
            <div className="chat-skeleton-assistant">
              <div className="skeleton-avatar" />
              <div className="chat-skeleton-lines">
                <div className="skeleton-bar w-full" />
                <div className="skeleton-bar w-3/4" />
              </div>
            </div>
          </div>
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

            {configuredProvidersCount === 0 && (
              <div className="onboarding-callout">
                <div className="onboarding-callout-copy">
                  <strong>Rozpocznij od podania własnego klucza API</strong>
                  <span>
                    Dodaj klucz OpenAI, Anthropic, Google Gemini, Groq lub lokalną Ollamę —
                    klucze przechowujesz lokalnie w przeglądarce lub na swoim koncie.
                  </span>
                </div>
                <div className="onboarding-callout-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => openAccountSettings("keys")}
                  >
                    <KeyRound size={14} />
                    <span>Dodaj klucze API</span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setViewMode("home")}
                  >
                    Strona główna
                  </button>
                </div>
              </div>
            )}

            <div className="provider-grid" role="group" aria-label="Wybór dostawcy">
              {PROVIDER_CARDS.map((card) => {
                const readyModel = models.find(
                  (m) => m.family === card.family && isModelReady(m, keys, serverGeminiReady, brokenModelIds)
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
                        {isActive ? "Aktywny" : readyModel ? "Gotowy" : "Dodaj klucz"}
                      </span>
                    </div>
                    <div className="provider-card-sub">
                      {card.providerName} · {card.modelsHint}
                    </div>
                  </button>
                );
              })}
            </div>

            <Composer app={app} />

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
        <div className="chat-stage-wrap">
          <div className="chat-scroll" ref={chatScrollRef} onScroll={updateScrollButton}>
            <div className={`chat-column ${compareMode ? "is-wide" : ""}`}>
              {messages.map((msg) => {
                if (msg.kind === "system-switch") {
                  return (
                    <div key={msg.id} className="switch-notice">
                      <span>{msg.content}</span>
                      {!isBusy && (
                        <button
                          type="button"
                          className="notice-dismiss-btn"
                          onClick={() => handleDeleteMessage(msg.id)}
                          aria-label="Usuń powiadomienie z wątku"
                          title="Usuń powiadomienie"
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                  );
                }
                if (msg.kind === "system-error") {
                  return (
                    <div key={msg.id} className="error-banner">
                      <span>{msg.content}</span>
                      {!isBusy && (
                        <button
                          type="button"
                          className="notice-dismiss-btn"
                          onClick={() => handleDeleteMessage(msg.id)}
                          aria-label="Usuń komunikat błędu z wątku"
                          title="Usuń komunikat błędu"
                        >
                          <X size={12} />
                        </button>
                      )}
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
                                    <button
                                      type="button"
                                      className="msg-attachment-img-btn"
                                      onClick={() =>
                                        setLightboxImage({ src: att.dataUrl!, alt: att.name })
                                      }
                                      title="Powiększ obraz"
                                    >
                                      <img
                                        src={att.dataUrl}
                                        alt={att.name}
                                        className="msg-attachment-img"
                                      />
                                    </button>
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
                              messageId={msg.id}
                              onOpenGithubModal={() => setGithubModalOpen(true)}
                            />
                          )}
                        </div>

                        {!isEditing && !isBusy && (
                          <div className="msg-user-actions">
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

                            {confirmDeleteMsgId === msg.id ? (
                              <div className="msg-delete-confirm">
                                <button
                                  type="button"
                                  className="thread-confirm-btn"
                                  onClick={() => {
                                    handleDeleteMessage(msg.id);
                                    setConfirmDeleteMsgId(null);
                                  }}
                                >
                                  Usuń
                                </button>
                                <button
                                  type="button"
                                  className="thread-cancel-btn"
                                  onClick={() => setConfirmDeleteMsgId(null)}
                                  aria-label="Anuluj usuwanie"
                                >
                                  <X size={11} />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="msg-delete-btn"
                                onClick={() => setConfirmDeleteMsgId(msg.id)}
                                title="Usuń wiadomość"
                                aria-label="Usuń wiadomość"
                              >
                                <Trash2 size={11} />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                }

                if (msg.kind === "assistant-compare" && msg.comparisons) {
                  const anyStreaming = msg.comparisons.some((c) => c.streaming);
                  return (
                    <div key={msg.id} className="compare-grid-wrap">
                    <div className="compare-grid">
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
                                  messageId={`${msg.id}:${entry.id}`}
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

                            {entry.meta &&
                              (() => {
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
                    {!isBusy && !anyStreaming && (
                      <div className="compare-grid-foot">
                        {confirmDeleteMsgId === msg.id ? (
                          <div className="msg-delete-confirm">
                            <button
                              type="button"
                              className="thread-confirm-btn"
                              onClick={() => {
                                handleDeleteMessage(msg.id);
                                setConfirmDeleteMsgId(null);
                              }}
                            >
                              Usuń porównanie
                            </button>
                            <button
                              type="button"
                              className="thread-cancel-btn"
                              onClick={() => setConfirmDeleteMsgId(null)}
                              aria-label="Anuluj usuwanie"
                            >
                              <X size={11} />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="msg-delete-btn"
                            onClick={() => setConfirmDeleteMsgId(msg.id)}
                            title="Usuń blok porównania"
                            aria-label="Usuń blok porównania"
                          >
                            <Trash2 size={12} />
                            <span>Usuń</span>
                          </button>
                        )}
                      </div>
                    )}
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
                            messageId={msg.id}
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

                      {msg.meta &&
                        (() => {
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

                                {!isBusy &&
                                  !msg.streaming &&
                                  (confirmDeleteMsgId === msg.id ? (
                                    <div className="msg-delete-confirm">
                                      <button
                                        type="button"
                                        className="thread-confirm-btn"
                                        onClick={() => {
                                          handleDeleteMessage(msg.id);
                                          setConfirmDeleteMsgId(null);
                                        }}
                                      >
                                        Usuń
                                      </button>
                                      <button
                                        type="button"
                                        className="thread-cancel-btn"
                                        onClick={() => setConfirmDeleteMsgId(null)}
                                        aria-label="Anuluj usuwanie"
                                      >
                                        <X size={11} />
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      className="msg-delete-btn"
                                      onClick={() => setConfirmDeleteMsgId(msg.id)}
                                      title="Usuń odpowiedź"
                                      aria-label="Usuń odpowiedź"
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  ))}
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

          {showScrollBottom && (
            <button
              type="button"
              className="scroll-bottom-btn"
              onClick={scrollToBottom}
              aria-label="Przewiń na dół"
            >
              <ArrowDown size={14} />
              <span>Przewiń na dół</span>
            </button>
          )}
        </div>
      )}

      {messages.length > 0 && (
        <div className="bottom-dock">
          <Composer app={app} />
        </div>
      )}

      {lightboxImage && (
        <div
          className="lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImage.alt}
          onClick={() => setLightboxImage(null)}
        >
          <div className="lightbox-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="lightbox-head">
              <span>{lightboxImage.alt}</span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setLightboxImage(null)}
                aria-label="Zamknij podgląd obrazu"
              >
                <X size={16} />
              </button>
            </div>
            <img src={lightboxImage.src} alt={lightboxImage.alt} className="lightbox-img" />
          </div>
        </div>
      )}
    </>
  );
}
