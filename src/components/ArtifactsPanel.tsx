import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  Monitor,
  Play,
  RotateCw,
  Smartphone,
  Tablet,
  Terminal,
  X,
  XCircle,
  Send,
  History,
} from "lucide-react";
import type { ArtifactItem } from "../types";
import { makeId } from "../utils/chat";
import { isPreviewableLang } from "./MarkdownContent";
import { formatTestReport, isTestCode, runTestsInSandbox, type TestRunReport } from "../services/testRunner";

import { touchExtras } from "../utils/extras";
const ARTIFACT_WIDTH_KEY = "kaskada_artifact_width_v1";
const VERSIONS_KEY = "kaskada_artifact_versions_v1";
const MAX_VERSIONS = 12;

interface ArtifactVersion {
  at: number;
  code: string;
  label: string;
}

/** Wersje łączy rodzaj i tytuł podglądu, więc kolejne wersje tej samej rzeczy trafiają do jednej historii. */
function versionKey(a: { lang: string; title: string }): string {
  return `${a.lang.toLowerCase()}:${a.title}`;
}

function loadVersions(id: string): ArtifactVersion[] {
  try {
    const all = JSON.parse(localStorage.getItem(VERSIONS_KEY) || "{}") as Record<string, ArtifactVersion[]>;
    return Array.isArray(all[id]) ? all[id] : [];
  } catch {
    return [];
  }
}

function saveVersions(id: string, versions: ArtifactVersion[]): void {
  try {
    const all = JSON.parse(localStorage.getItem(VERSIONS_KEY) || "{}") as Record<string, ArtifactVersion[]>;
    all[id] = versions;
    const ids = Object.keys(all);
    if (ids.length > 60) delete all[ids[0]];
    localStorage.setItem(VERSIONS_KEY, JSON.stringify(all));
    touchExtras();
  } catch {
    // ignore — historia wersji jest dodatkiem
  }
}

interface ArtifactsPanelProps {
  artifact: ArtifactItem | null;
  theme?: "dark" | "light";
  onResizingChange?: (resizing: boolean) => void;
  onClose: () => void;
  /** Wysyła wiadomość do czatu (np. wynik testów do poprawy przez model). */
  onSendToModel?: (text: string) => void;
}

type DeviceViewport = "full" | "tablet" | "mobile";
type SvgBackdropMode = "auto" | "dark" | "light";

interface HtmlConsoleEntry {
  id: string;
  level: "log" | "warn" | "error";
  text: string;
}

function injectHtmlConsoleBridge(html: string, channelId: string): string {
  const safeChannelId = JSON.stringify(channelId);
  const bridge = `<script>(function(){
    if(window.__kaskadaConsoleBridge)return;window.__kaskadaConsoleBridge=true;
    var cid=${safeChannelId};
    var send=function(level,args){
      try{
        var text=Array.prototype.slice.call(args).map(function(a){
          if(typeof a==="string")return a;
          try{return JSON.stringify(a);}catch(e){return String(a);}
        }).join(" ");
        parent.postMessage({__kaskadaHtmlConsole:true,__kaskadaChannelId:cid,level:level,text:text},"*");
      }catch(e){}
    };
    ["log","warn","error"].forEach(function(lvl){
      var orig=console[lvl];
      console[lvl]=function(){send(lvl,arguments);if(orig)return orig.apply(console,arguments);};
    });
    window.addEventListener("error",function(ev){
      send("error",[ev.message||"Błąd skryptu"]);
    });
    window.addEventListener("unhandledrejection",function(ev){
      send("error",["Unhandled Promise:",ev.reason&&ev.reason.message?ev.reason.message:String(ev.reason)]);
    });
  })();<\/script>`;

  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (match) => `${match}${bridge}`);
  }
  if (/<body[^>]*>/i.test(html)) {
    return html.replace(/<body[^>]*>/i, (match) => `${match}${bridge}`);
  }
  return `${bridge}${html}`;
}

export function ArtifactsPanel({
  artifact,
  theme = "dark",
  onResizingChange,
  onClose,
  onSendToModel,
}: ArtifactsPanelProps) {
  const canPreview = artifact ? isPreviewableLang(artifact.lang) : false;
  const isSvg = artifact?.lang.toLowerCase() === "svg";
  const isTestMode = artifact
    ? artifact.mode === "test" || (!canPreview && isTestCode(artifact.lang, artifact.code))
    : false;

  const [tab, setTab] = useState<"preview" | "code">(
    canPreview || isTestMode ? "preview" : "code"
  );
  const [draftCode, setDraftCode] = useState(artifact?.code ?? "");
  const [copied, setCopied] = useState(false);
  const [viewport, setViewport] = useState<DeviceViewport>("full");
  const [svgBg, setSvgBg] = useState<SvgBackdropMode>("auto");
  const [isResizing, setIsResizing] = useState(false);
  const [runNonce, setRunNonce] = useState(0);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [htmlLogs, setHtmlLogs] = useState<HtmlConsoleEntry[]>([]);
  const [testReport, setTestReport] = useState<TestRunReport | null>(null);
  const latestWidthRef = useRef<number | null>(null);
  const [versions, setVersions] = useState<ArtifactVersion[]>([]);
  const [versionsOpen, setVersionsOpen] = useState(false);

  const channelId = useMemo(() => makeId(), [artifact?.id, runNonce]);

  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(ARTIFACT_WIDTH_KEY));
      if (Number.isFinite(saved) && saved >= 320 && saved <= 1100) {
        document.documentElement.style.setProperty("--artifact-width", `${saved}px`);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!artifact) return;
    const previewable = isPreviewableLang(artifact.lang);
    const testCandidate =
      artifact.mode === "test" || (!previewable && isTestCode(artifact.lang, artifact.code));
    setDraftCode(artifact.code);
    {
      const stored = loadVersions(versionKey(artifact));
      const base = stored.length ? stored : [{ at: Date.now(), code: artifact.code, label: "Oryginał" }];
      // Jeśli model przysłał nowszą wersję pod tym samym identyfikatorem, dopisujemy ją do historii.
      const last = base[base.length - 1];
      const next = last.code === artifact.code ? base : [...base, { at: Date.now(), code: artifact.code, label: "Od modelu" }].slice(-MAX_VERSIONS);
      setVersions(next);
      saveVersions(versionKey(artifact), next);
      setVersionsOpen(false);
    }
    setTab(artifact.mode === "code" ? "code" : previewable || testCandidate ? "preview" : "code");
    setHtmlLogs([]);
    setTestReport(null);
    setRunNonce((n) => n + 1);
  }, [artifact]);

  // Listen for HTML console logs from iframe (verified via per-run channelId)
  useEffect(() => {
    if (!artifact || !canPreview) return;
    const onMsg = (event: MessageEvent) => {
      const data = event.data as {
        __kaskadaHtmlConsole?: boolean;
        __kaskadaChannelId?: string;
        level?: "log" | "warn" | "error";
        text?: string;
      } | null;
      if (!data || !data.__kaskadaHtmlConsole || data.__kaskadaChannelId !== channelId) return;
      const level = data.level === "error" || data.level === "warn" ? data.level : "log";
      setHtmlLogs((prev) => [
        ...prev.slice(-99),
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          level,
          text: String(data.text ?? ""),
        },
      ]);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [artifact, canPreview, channelId]);

  // Execute tests when in test mode
  useEffect(() => {
    if (!artifact || !isTestMode || tab !== "preview") return;
    const cancel = runTestsInSandbox(artifact.lang, draftCode, (report) => {
      setTestReport(report);
    });
    return cancel;
  }, [artifact, isTestMode, tab, runNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const startResize = (e: React.MouseEvent<HTMLDivElement>) => {
    if (window.innerWidth <= 900) return;
    e.preventDefault();
    setIsResizing(true);
    onResizingChange?.(true);

    const onMove = (moveEvent: MouseEvent) => {
      const maxWidth = Math.max(360, Math.floor(window.innerWidth * 0.64));
      const nextWidth = Math.min(maxWidth, Math.max(320, window.innerWidth - moveEvent.clientX));
      latestWidthRef.current = nextWidth;
      document.documentElement.style.setProperty("--artifact-width", `${nextWidth}px`);
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setIsResizing(false);
      onResizingChange?.(false);
      if (latestWidthRef.current !== null) {
        try {
          localStorage.setItem(ARTIFACT_WIDTH_KEY, String(latestWidthRef.current));
        } catch {
          // ignore
        }
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const srcDoc = useMemo(() => {
    if (!artifact || !canPreview) return "";
    const resolvedSvgBg =
      svgBg === "light" ? "#f8fafc" : svgBg === "dark" ? "#0b0d12" : theme === "light" ? "#f8fafc" : "#0b0d12";
    const base = isSvg
      ? `<!DOCTYPE html><html><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:${resolvedSvgBg};">${draftCode}</body></html>`
      : draftCode;
    return injectHtmlConsoleBridge(base, channelId);
  }, [artifact, canPreview, isSvg, svgBg, theme, draftCode, channelId]);

  if (!artifact) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(draftCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  const handleDownload = () => {
    const ext = artifact.lang === "kod" ? "txt" : artifact.lang;
    const blob = new Blob([draftCode], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = isTestMode ? `tests.${ext}` : `artifact.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRerun = () => {
    if (artifact && versions.length > 0 && versions[versions.length - 1].code !== draftCode) {
      const next = [...versions, { at: Date.now(), code: draftCode, label: "Własna edycja" }].slice(-MAX_VERSIONS);
      setVersions(next);
      saveVersions(versionKey(artifact), next);
    }
    setHtmlLogs([]);
    setTab("preview");
    setRunNonce((n) => n + 1);
  };

  const htmlErrorCount = htmlLogs.filter((l) => l.level === "error").length;

  return (
    <aside className="artifacts-panel" aria-label="Panel podglądu i testów">
      <div
        className={`artifacts-resize-handle ${isResizing ? "is-active" : ""}`}
        onMouseDown={startResize}
        role="separator"
        aria-orientation="vertical"
        aria-label="Zmień szerokość panelu podglądu"
        title="Przeciągnij, aby zmienić szerokość panelu"
      />
      <div className="artifacts-header">
        <div className="artifacts-title min-w-0">
          <span className="artifacts-lang font-mono shrink-0">{artifact.lang.toUpperCase()}</span>
          <span aria-hidden="true">·</span>
          <span className="truncate">{artifact.title}</span>
        </div>
        <div className="artifacts-tools">
          {(canPreview || isTestMode) && (
            <div className="segmented-control">
              <button
                type="button"
                className={tab === "preview" ? "active" : ""}
                onClick={() => setTab("preview")}
              >
                {isTestMode ? "Wynik testów" : "Podgląd"}
              </button>
              <button
                type="button"
                className={tab === "code" ? "active" : ""}
                onClick={() => setTab("code")}
              >
                Kod
              </button>
            </div>
          )}
          {(canPreview || isTestMode) && (
            <button
              type="button"
              className="icon-btn-sm"
              onClick={handleRerun}
              title={isTestMode ? "Uruchom testy ponownie" : "Odśwież podgląd HTML"}
            >
              <RotateCw size={12} />
              <span className="artifacts-btn-label">{isTestMode ? "Uruchom" : "Odśwież"}</span>
            </button>
          )}
          {versions.length > 1 && (
            <div className="artifacts-versions">
              <button type="button" className="icon-btn-sm" onClick={() => setVersionsOpen((v) => !v)} aria-expanded={versionsOpen} title="Historia wersji">
                <History size={12} />
                <span className="artifacts-btn-label">Wersje ({versions.length})</span>
              </button>
              {versionsOpen && (
                <div className="k-menu artifacts-versions-menu" role="menu">
                  {[...versions].reverse().map((v, i) => (
                    <button
                      key={v.at + "-" + i}
                      type="button"
                      className={`k-menu-item ${v.code === draftCode ? "is-on" : ""}`}
                      onClick={() => {
                        setDraftCode(v.code);
                        setVersionsOpen(false);
                        setHtmlLogs([]);
                        setRunNonce((n) => n + 1);
                      }}
                    >
                      <span>{v.label}</span>
                      <span className="k-faint" style={{ marginLeft: "auto" }}>{new Date(v.at).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" })}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <button type="button" className="icon-btn-sm" onClick={handleCopy} title="Kopiuj kod">
            {copied ? <Check size={12} /> : <Copy size={12} />}
            <span className="artifacts-btn-label">{copied ? "Skopiowano" : "Kopiuj"}</span>
          </button>
          <button type="button" className="icon-btn-sm" onClick={handleDownload} title="Pobierz plik">
            <Download size={12} />
            <span className="artifacts-btn-label">Pobierz</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            title="Zamknij panel"
            aria-label="Zamknij panel"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Sub-toolbar for HTML viewport testing */}
      {canPreview && tab === "preview" && (
        <div className="artifacts-subbar">
          <div className="segmented-control" role="group" aria-label="Rozmiar ekranu podglądu">
            <button
              type="button"
              className={viewport === "full" ? "active" : ""}
              onClick={() => setViewport("full")}
              title="Pełny rozmiar"
            >
              <Monitor size={12} />
              <span>Desktop</span>
            </button>
            <button
              type="button"
              className={viewport === "tablet" ? "active" : ""}
              onClick={() => setViewport("tablet")}
              title="Tablet 768px"
            >
              <Tablet size={12} />
              <span>Tablet</span>
            </button>
            <button
              type="button"
              className={viewport === "mobile" ? "active" : ""}
              onClick={() => setViewport("mobile")}
              title="Telefon 390px"
            >
              <Smartphone size={12} />
              <span>Telefon</span>
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {isSvg && (
              <div className="segmented-control" role="group" aria-label="Tło podglądu SVG">
                <button
                  type="button"
                  className={svgBg === "auto" ? "active" : ""}
                  onClick={() => setSvgBg("auto")}
                  title="Dopasuj tło do motywu aplikacji"
                >
                  Auto
                </button>
                <button
                  type="button"
                  className={svgBg === "dark" ? "active" : ""}
                  onClick={() => setSvgBg("dark")}
                  title="Ciemne tło podglądu SVG"
                >
                  Ciemne
                </button>
                <button
                  type="button"
                  className={svgBg === "light" ? "active" : ""}
                  onClick={() => setSvgBg("light")}
                  title="Jasne tło podglądu SVG"
                >
                  Jasne
                </button>
              </div>
            )}

            <button
              type="button"
              className={`icon-btn-sm ${consoleOpen ? "is-lit" : ""}`}
              onClick={() => setConsoleOpen((v) => !v)}
            >
              <Terminal size={12} />
              <span className="font-mono tabular-nums">
                Konsola ({htmlLogs.length})
                {htmlErrorCount > 0 ? ` · ${htmlErrorCount} błędów` : ""}
              </span>
            </button>
          </div>
        </div>
      )}

      <div className="artifacts-body">
        {tab === "preview" && canPreview ? (
          <div className="artifacts-preview-col">
            <div className={`artifacts-stage is-${viewport}`}>
              <iframe
                key={runNonce}
                className="artifacts-iframe"
                title={artifact.title}
                sandbox="allow-scripts"
                srcDoc={srcDoc}
              />
            </div>

            {consoleOpen && (
              <div className="artifacts-console">
                <div className="artifacts-console-head">
                  <span>Konsola strony HTML</span>
                  <button
                    type="button"
                    className="icon-btn-xs"
                    onClick={() => setHtmlLogs([])}
                    title="Wyczyść konsolę"
                  >
                    Wyczyść
                  </button>
                </div>
                <div className="artifacts-console-body font-mono">
                  {htmlLogs.length === 0 ? (
                    <div className="artifacts-console-empty">
                      Brak komunikatów w konsoli. Wywołania console.log oraz błędy JS pojawią się tutaj.
                    </div>
                  ) : (
                    htmlLogs.map((entry) => (
                      <div key={entry.id} className={`artifacts-console-line is-${entry.level}`}>
                        <span>{entry.level === "error" ? "[Błąd]" : entry.level === "warn" ? "[Uwaga]" : ">"}</span>
                        <span>{entry.text}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        ) : tab === "preview" && isTestMode ? (
          <div className="test-runner-view">
            {/* Summary Strip */}
            <div className="test-summary-bar">
              <div className="test-summary-status">
                {!testReport || testReport.status === "running" ? (
                  <>
                    <Loader2 size={15} className="animate-spin text-[var(--accent)] shrink-0" />
                    <span>Uruchamianie testów w piaskownicy...</span>
                  </>
                ) : testReport.status === "error" ? (
                  <>
                    <AlertTriangle size={15} className="text-[var(--danger)] shrink-0" />
                    <span className="text-[var(--danger)]">Błąd uruchomienia testów</span>
                  </>
                ) : testReport.failed > 0 ? (
                  <>
                    <XCircle size={15} className="text-[var(--danger)] shrink-0" />
                    <span className="text-[var(--danger)]">Testy wykazały błędy</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={15} className="text-[var(--success)] shrink-0" />
                    <span className="text-[var(--success)]">Wszystkie testy zaliczone</span>
                  </>
                )}
              </div>

              {testReport && (
                <div className="test-summary-metrics font-mono tabular-nums">
                  <span>Zaliczono: {testReport.passed}/{testReport.total}</span>
                  {testReport.failed > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[var(--danger)]">Błędy: {testReport.failed}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{testReport.durationMs} ms</span>
                </div>
              )}
            </div>

            {testReport?.errorMessage && (
              <div className="test-error-banner font-mono">{testReport.errorMessage}</div>
            )}

            {testReport && testReport.status !== "running" && onSendToModel && (
              <div className="test-feedback-bar">
                <span>{testReport.failed > 0 || testReport.status === "error" ? "Pokaż ten wynik modelowi, żeby poprawił kod." : "Chcesz, żeby model dopisał kolejne przypadki?"}</span>
                <button
                  type="button"
                  className="icon-btn-sm is-lit"
                  onClick={() => {
                    const bad = testReport.failed > 0 || testReport.status === "error";
                    onSendToModel(
                      `Uruchomiłem testy w przeglądarce:\n\n\`\`\`text\n${formatTestReport(testReport)}\n\`\`\`\n\n${bad ? "Popraw kod tak, aby testy przechodziły, i pokaż pełną poprawioną wersję." : "Wszystkie przeszły. Dopisz brakujące przypadki brzegowe."}`
                    );
                    onClose();
                  }}
                >
                  <Send size={12} />
                  <span>{testReport.failed > 0 || testReport.status === "error" ? "Popraw błędy" : "Wyślij wynik"}</span>
                </button>
              </div>
            )}

            <div className="test-cases-scroll">
              {testReport && testReport.cases.length === 0 && testReport.status === "done" && (
                <div className="test-empty">
                  Nie znaleziono bloków testowych (`test`, `it`, `describe`) do wykonania.
                </div>
              )}

              {testReport?.cases.map((tc) => (
                <div key={tc.id} className={`test-case-row is-${tc.status}`}>
                  <div className="test-case-main">
                    {tc.status === "pass" ? (
                      <CheckCircle2 size={14} className="text-[var(--success)] shrink-0 mt-0.5" />
                    ) : (
                      <XCircle size={14} className="text-[var(--danger)] shrink-0 mt-0.5" />
                    )}
                    <div className="test-case-text">
                      <div className="test-case-title">{tc.name}</div>
                      <div className="test-case-meta font-mono tabular-nums">
                        <span>{tc.suite}</span>
                        <span aria-hidden="true">·</span>
                        <span>{tc.status === "pass" ? "Zaliczony" : "Błąd"}</span>
                        <span aria-hidden="true">·</span>
                        <span>{tc.durationMs} ms</span>
                      </div>
                    </div>
                  </div>
                  {tc.error && (
                    <pre className="test-case-error font-mono">
                      <code>{tc.error}</code>
                    </pre>
                  )}
                </div>
              ))}

              {testReport && testReport.logs.length > 0 && (
                <div className="test-logs-section">
                  <div className="test-logs-title">Wyjście konsoli ({testReport.logs.length})</div>
                  <pre className="test-logs-pre font-mono">
                    <code>{testReport.logs.join("\n")}</code>
                  </pre>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="artifacts-code-editor-wrap">
            {(canPreview || isTestMode) && (
              <div className="artifacts-subbar">
                <span className="text-xs text-[var(--text-muted)]">
                  Możesz edytować kod i uruchomić ponownie:
                </span>
                <button type="button" className="icon-btn-sm is-lit" onClick={handleRerun}>
                  <Play size={12} />
                  <span>{isTestMode ? "Uruchom testy" : "Zastosuj w podglądzie"}</span>
                </button>
              </div>
            )}
            <textarea
              value={draftCode}
              onChange={(e) => setDraftCode(e.target.value)}
              spellCheck={false}
              aria-label="Edytor kodu podglądu"
              className="artifacts-code-textarea font-mono"
            />
          </div>
        )}
      </div>
    </aside>
  );
}
