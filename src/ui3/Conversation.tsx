import { useEffect, useState } from "react";
import { windowMessages } from "../utils/chat";
import { ArrowDown, Check, GitBranch, ChevronLeft, ChevronRight, Copy, Pencil, RefreshCw, Trash2, Volume2, VolumeX, X } from "lucide-react";
import { MarkdownContent } from "../components/MarkdownContent";
import { getProviderTone, ProviderLogo } from "../components/ProviderLogo";
import type { AppController } from "../hooks/useAppController";
import type { ChatMessage, ModelConfig } from "../types";
import { formatMessageTokens } from "../utils/chat";
import { formatDuration, formatMessageCostLabel } from "../utils/cost";
import { BrokenBadge, FreeBadge, PaidBadge } from "./Bits";
import { useDismiss } from "./useDismiss";
import { useRef } from "react";
import { cycleVariant, loadOthers, type Variant } from "../utils/versions";
import { canSpeak, speak, stopSpeaking } from "../utils/speech";

function Elapsed({ since, now, label }: { since?: number; now: number; label: string }) {
  const text = since ? formatDuration(Math.max(100, now - since)) : "";
  return (
    <div className="k-wait" role="status">
      <span className="k-dots" aria-hidden="true">
        <i /><i /><i />
      </span>
      {label}
      {text && <span className="k-faint"> · {text}</span>}
    </div>
  );
}

const PAGE = 60;

export function Conversation({ app }: { app: AppController }) {
  const {
    messages, models, readyModels, modelIssues, currentModel, isBusy, nowTick, compareMode, chatScrollRef, chatEndRef,
    copiedMsgId, retryMenuMsgId, setRetryMenuMsgId, editingMsgId, setEditingMsgId, editingDraft, setEditingDraft,
    setActiveArtifact, setGithubModalOpen, handleCopyMessage, handleRetryWithModel, handleSaveEditedPrompt,
    handleSelectCompareWinner, handleDeleteMessage, handleBranchThread, activeThreadId, updateThreadMessages, syncThreadAfterTurn,
  } = app;
  const [variantTick, setVariantTick] = useState(0);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const switchVariant = (msg: ChatMessage, dir: 1 | -1) => {
    if (!activeThreadId) return;
    const current: Variant = { content: msg.content, meta: msg.meta };
    const next = cycleVariant(msg.id, current, dir);
    if (!next) return;
    updateThreadMessages(activeThreadId, (prev) => prev.map((m) => (m.id === msg.id ? { ...m, content: next.content, meta: next.meta } : m)));
    syncThreadAfterTurn(activeThreadId);
    setVariantTick((n) => n + 1);
  };

  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [showDown, setShowDown] = useState(false);
  const retryRef = useRef<HTMLDivElement | null>(null);
  useDismiss(retryRef, retryMenuMsgId !== null, () => setRetryMenuMsgId(null));

  useEffect(() => {
    if (!confirmId) return;
    const t = window.setTimeout(() => setConfirmId(null), 3500);
    return () => window.clearTimeout(t);
  }, [confirmId]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setLightbox(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightbox]);

  const onScroll = () => {
    const el = chatScrollRef.current;
    if (el) setShowDown(el.scrollHeight - el.scrollTop - el.clientHeight > 200);
  };
  useEffect(onScroll, [messages.length, activeThreadId]);

  // Długie rozmowy: renderujemy ostatnie PAGE wiadomości, starsze doczytujemy na żądanie.
  const [visibleCount, setVisibleCount] = useState(PAGE);
  useEffect(() => setVisibleCount(PAGE), [activeThreadId]);
  const { shown: shownMessages, hidden: hiddenCount } = windowMessages(messages, visibleCount);

  const byName = (name?: string): ModelConfig | undefined => models.find((m) => m.name === name);
  const byId = (id?: string): ModelConfig | undefined => models.find((m) => m.id === id);

  const deleteBtn = (id: string, label: string) =>
    confirmId === id ? (
      <button type="button" className="k-act is-danger" onClick={() => { handleDeleteMessage(id); setConfirmId(null); }}>
        Na pewno?
      </button>
    ) : (
      <button type="button" className="k-act" aria-label={label} title={label} onClick={() => setConfirmId(id)}>
        <Trash2 size={14} />
      </button>
    );

  const renderMeta = (msg: ChatMessage) => {
    const m = msg.meta;
    if (!m) return null;
    const cost = formatMessageCostLabel(m, models);
    const dur = formatDuration(m.ms);
    const model = byName(m.modelName);
    return (
      <span className="k-meta">
        {m.modelName}
        {model && <PaidBadge model={model} />}
        {model && <FreeBadge model={model} />}
        <span className="k-faint">
          {" · "}
          {formatMessageTokens(m)}
          {cost ? ` · ${cost}` : ""}
          {dur ? ` · ${dur}` : ""}
        </span>
      </span>
    );
  };

  return (
    <div className="k-scroll" ref={chatScrollRef} onScroll={onScroll}>
      <div className={`k-thread ${compareMode ? "is-wide" : ""}`}>
        {hiddenCount > 0 && (
          <button type="button" className="k-btn k-older" onClick={() => setVisibleCount((n) => n + PAGE)}>
            Pokaż starsze wiadomości ({hiddenCount})
          </button>
        )}
        {shownMessages.map((msg) => {
          if (msg.kind === "system-switch" || msg.kind === "system-error") {
            return (
              <div key={msg.id} className={`k-notice ${msg.kind === "system-error" ? "is-error" : ""}`} role={msg.kind === "system-error" ? "alert" : "status"}>
                <span>{msg.content}</span>
                {!isBusy && (
                  <button type="button" className="k-icon" aria-label="Ukryj" onClick={() => handleDeleteMessage(msg.id)}>
                    <X size={13} />
                  </button>
                )}
              </div>
            );
          }

          if (msg.kind === "user") {
            const editing = editingMsgId === msg.id;
            return (
              <div key={msg.id} className="k-user">
                <div className="k-user-bubble">
                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="k-user-files">
                      {msg.attachments.map((a) =>
                        a.kind === "image" && a.dataUrl ? (
                          <button key={a.id} type="button" className="k-thumb" onClick={() => setLightbox({ src: a.dataUrl!, alt: a.name })} aria-label={`Powiększ ${a.name}`}>
                            <img src={a.dataUrl} alt={a.name} />
                          </button>
                        ) : (
                          <span key={a.id} className="k-file-tag">{a.name}</span>
                        )
                      )}
                    </div>
                  )}
                  {editing ? (
                    <div className="k-edit">
                      <textarea
                        autoFocus
                        value={editingDraft}
                        rows={Math.min(10, Math.max(2, editingDraft.split("\n").length))}
                        onChange={(e) => setEditingDraft(e.target.value)}
                      />
                      <div className="k-edit-row">
                        <button type="button" className="k-btn" onClick={() => setEditingMsgId(null)}>Anuluj</button>
                        <button type="button" className="k-btn is-primary" disabled={!editingDraft.trim()} onClick={() => void handleSaveEditedPrompt(msg.id)}>
                          Wyślij ponownie
                        </button>
                      </div>
                    </div>
                  ) : (
                    <MarkdownContent content={msg.content} messageId={msg.id} onOpenGithubModal={() => setGithubModalOpen(true)} />
                  )}
                </div>
                {!editing && !isBusy && (
                  <div className="k-acts is-right">
                    <button type="button" className="k-act" aria-label="Edytuj" title="Edytuj i wyślij ponownie" onClick={() => { setEditingMsgId(msg.id); setEditingDraft(msg.content); }}>
                      <Pencil size={14} />
                    </button>
                    {deleteBtn(msg.id, "Usuń wiadomość")}
                  </div>
                )}
              </div>
            );
          }

          if (msg.kind === "assistant-compare" && msg.comparisons) {
            return (
              <div key={msg.id} className="k-compare">
                {msg.comparisons.map((e) => {
                  const picked = msg.selectedCompareId === e.id;
                  const mdl = byId(e.modelId);
                  return (
                    <section key={e.id} className={`k-col ${picked ? "is-picked" : ""}`}>
                      <header>
                        <span className={`k-avatar ${getProviderTone(e.provider)}`}><ProviderLogo provider={e.provider} size={13} /></span>
                        <strong>{e.modelName}</strong>
                        {mdl && <PaidBadge model={mdl} />}
                        {mdl && <FreeBadge model={mdl} />}
                        <BrokenBadge reason={modelIssues[e.modelId]} />
                        <button
                          type="button"
                          className={`k-btn ${picked ? "is-primary" : ""}`}
                          disabled={Boolean(e.error) || Boolean(e.streaming)}
                          onClick={() => handleSelectCompareWinner(msg.id, e.id)}
                        >
                          {picked ? <><Check size={13} /> Wybrana</> : "Wybierz"}
                        </button>
                      </header>
                      <div className={`k-prose ${e.streaming && e.content ? "is-streaming" : ""}`}>
                        {e.error ? (
                          <div className="k-notice is-error">{e.error}</div>
                        ) : e.streaming && !e.content ? (
                          <Elapsed since={e.startedAt} now={nowTick} label={`Czekam na ${e.modelName}`} />
                        ) : (
                          <MarkdownContent content={e.content} messageId={`${msg.id}:${e.id}`} onOpenArtifact={(a) => setActiveArtifact(a)} onOpenGithubModal={() => setGithubModalOpen(true)} />
                        )}
                      </div>
                      {e.meta && (
                        <footer className="k-foot">
                          <span className="k-meta k-faint">
                            {formatMessageTokens(e.meta)}
                            {formatMessageCostLabel(e.meta, models, e.modelId) ? ` · ${formatMessageCostLabel(e.meta, models, e.modelId)}` : ""}
                          </span>
                          <button type="button" className="k-act" aria-label="Kopiuj" onClick={() => void handleCopyMessage(e.id, e.content)}>
                            {copiedMsgId === e.id ? <Check size={14} /> : <Copy size={14} />}
                          </button>
                        </footer>
                      )}
                    </section>
                  );
                })}
                {!isBusy && !msg.comparisons.some((c) => c.streaming) && (
                  <div className="k-acts is-right k-compare-del">{deleteBtn(msg.id, "Usuń porównanie")}</div>
                )}
              </div>
            );
          }

          const provider = msg.meta?.provider ?? msg.streamingProvider ?? currentModel?.provider;
          const waitName = msg.streamingModelName || currentModel?.name || "modelu";
          return (
            <div key={msg.id} className="k-assistant">
              <span className={`k-avatar ${getProviderTone(provider)}`}><ProviderLogo provider={provider} size={15} /></span>
              <div className="k-assistant-body">
                {msg.streaming && !msg.content ? (
                  <Elapsed since={msg.streamingStartedAt} now={nowTick} label={`Czekam na ${waitName}`} />
                ) : (
                  <div className={`k-prose ${msg.streaming ? "is-streaming" : ""}`}>
                    <MarkdownContent content={msg.content} messageId={msg.id} onOpenArtifact={(a) => setActiveArtifact(a)} onOpenGithubModal={() => setGithubModalOpen(true)} />
                  </div>
                )}
                {msg.attachments?.filter((a) => a.kind === "image" && a.dataUrl).map((a) => (
                  <button key={a.id} type="button" className="k-gen-img" onClick={() => setLightbox({ src: a.dataUrl!, alt: a.name })} aria-label={`Powiększ: ${a.name}`}>
                    <img src={a.dataUrl} alt={a.name} />
                  </button>
                ))}
                {msg.streaming && msg.content && <Elapsed since={msg.streamingStartedAt} now={nowTick} label={waitName} />}
                {msg.meta && !msg.streaming && (
                  <footer className="k-foot">
                    {renderMeta(msg)}
                    {(() => {
                      void variantTick;
                      const others = loadOthers(msg.id);
                      return others.length > 0 && !isBusy ? (
                        <span className="k-variants" aria-label="Wersje odpowiedzi">
                          <button type="button" className="k-act" aria-label="Poprzednia wersja" onClick={() => switchVariant(msg, -1)}><ChevronLeft size={14} /></button>
                          <span className="k-faint">{others.length + 1} wersje</span>
                          <button type="button" className="k-act" aria-label="Następna wersja" onClick={() => switchVariant(msg, 1)}><ChevronRight size={14} /></button>
                        </span>
                      ) : null;
                    })()}
                    <span className="k-acts">
                      {!isBusy && (
                        <button type="button" className="k-act" aria-label="Rozgałęź rozmowę" title="Nowa rozmowa od tego miejsca" onClick={() => handleBranchThread(msg.id)}>
                          <GitBranch size={14} />
                        </button>
                      )}
                      {!isBusy && readyModels.length > 0 && (
                        <span className="k-retry" ref={retryMenuMsgId === msg.id ? retryRef : undefined}>
                          <button type="button" className="k-act" aria-label="Ponów innym modelem" title="Ponów innym modelem" onClick={() => setRetryMenuMsgId((c) => (c === msg.id ? null : msg.id))}>
                            <RefreshCw size={14} />
                          </button>
                          {retryMenuMsgId === msg.id && (
                            <div className="k-menu k-retry-menu" role="menu">
                              <div className="k-menu-label">Ponów odpowiedź modelem</div>
                              {readyModels.map((m) => (
                                <button key={m.id} type="button" className="k-menu-item" onClick={() => void handleRetryWithModel(msg.id, m)}>
                                  {m.name}
                                  <PaidBadge model={m} />
                                  <FreeBadge model={m} />
                                  <BrokenBadge reason={modelIssues[m.id]} />
                                </button>
                              ))}
                            </div>
                          )}
                        </span>
                      )}
                      {canSpeak() && (
                        <button
                          type="button"
                          className="k-act"
                          aria-label={speakingId === msg.id ? "Zatrzymaj czytanie" : "Przeczytaj na głos"}
                          title={speakingId === msg.id ? "Zatrzymaj czytanie" : "Przeczytaj na głos"}
                          onClick={() => {
                            if (speakingId === msg.id) { stopSpeaking(); setSpeakingId(null); return; }
                            setSpeakingId(msg.id);
                            speak(msg.content, () => setSpeakingId((c) => (c === msg.id ? null : c)));
                          }}
                        >
                          {speakingId === msg.id ? <VolumeX size={14} /> : <Volume2 size={14} />}
                        </button>
                      )}
                      <button type="button" className="k-act" aria-label="Kopiuj" title="Kopiuj" onClick={() => void handleCopyMessage(msg.id, msg.content)}>
                        {copiedMsgId === msg.id ? <Check size={14} /> : <Copy size={14} />}
                      </button>
                      {!isBusy && deleteBtn(msg.id, "Usuń odpowiedź")}
                    </span>
                  </footer>
                )}
              </div>
            </div>
          );
        })}
        <div ref={chatEndRef} />
      </div>

      {showDown && (
        <button type="button" className="k-down" aria-label="Przewiń na dół" onClick={() => chatEndRef.current?.scrollIntoView({ behavior: "smooth" })}>
          <ArrowDown size={16} />
        </button>
      )}

      {lightbox && (
        <div className="k-overlay" role="dialog" aria-modal="true" aria-label={lightbox.alt} onClick={() => setLightbox(null)}>
          <img className="k-lightbox" src={lightbox.src} alt={lightbox.alt} />
        </div>
      )}
    </div>
  );
}
