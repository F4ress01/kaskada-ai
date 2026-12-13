import { useEffect, useState } from "react";
import { Check, Copy, Download, X } from "lucide-react";
import type { ArtifactItem } from "../types";
import { isPreviewableLang } from "./MarkdownContent";

interface ArtifactsPanelProps {
  artifact: ArtifactItem | null;
  onClose: () => void;
}

export function ArtifactsPanel({ artifact, onClose }: ArtifactsPanelProps) {
  const canPreview = artifact ? isPreviewableLang(artifact.lang) : false;
  const [tab, setTab] = useState<"preview" | "code">(canPreview ? "preview" : "code");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (artifact) {
      setTab(isPreviewableLang(artifact.lang) ? "preview" : "code");
    }
  }, [artifact]);

  if (!artifact) return null;

  const srcDoc =
    artifact.lang.toLowerCase() === "svg"
      ? `<!DOCTYPE html><html><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#191816;">${artifact.code}</body></html>`
      : artifact.code;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(artifact.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  const handleDownload = () => {
    const ext = artifact.lang === "kod" ? "txt" : artifact.lang;
    const blob = new Blob([artifact.code], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `artifact.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <aside className="c-artifacts-panel" aria-label="Panel Artifacts">
      <div className="c-artifacts-header">
        <div className="c-artifacts-title">
          <span className="c-artifacts-lang">{artifact.lang.toUpperCase()}</span>
          <span aria-hidden="true">·</span>
          <span>{artifact.title}</span>
        </div>
        <div className="c-artifacts-tools">
          {canPreview && (
            <div className="c-segmented">
              <button
                type="button"
                className={tab === "preview" ? "active" : ""}
                onClick={() => setTab("preview")}
              >
                Podgląd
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
          <button type="button" className="c-icon-mini" onClick={handleCopy}>
            {copied ? <Check size={12} /> : <Copy size={12} />}
            <span>{copied ? "Skopiowano" : "Kopiuj"}</span>
          </button>
          <button type="button" className="c-icon-mini" onClick={handleDownload}>
            <Download size={12} />
            <span>Pobierz</span>
          </button>
          <button
            type="button"
            className="c-icon-btn"
            onClick={onClose}
            title="Zamknij panel Artifacts"
            aria-label="Zamknij panel Artifacts"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="c-artifacts-body">
        {tab === "preview" && canPreview ? (
          <iframe
            className="c-artifacts-iframe"
            title={artifact.title}
            sandbox="allow-scripts"
            srcDoc={srcDoc}
          />
        ) : (
          <pre className="c-artifacts-code">
            <code>{artifact.code}</code>
          </pre>
        )}
      </div>
    </aside>
  );
}
