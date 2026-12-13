import { useState, type ReactNode } from "react";
import { Check, Copy, PanelRightOpen } from "lucide-react";
import type { ArtifactItem } from "../types";

export function isPreviewableLang(lang: string): boolean {
  const l = lang.toLowerCase();
  return l === "html" || l === "svg" || l === "htm";
}

export function extractLatestArtifact(text: string): ArtifactItem | null {
  const matches = [...text.matchAll(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g)];
  for (let i = matches.length - 1; i >= 0; i--) {
    const lang = (matches[i][1] || "kod").toLowerCase();
    const code = matches[i][2].trim();
    if (isPreviewableLang(lang) && code.length > 15) {
      return {
        id: `art-${i}-${code.length}`,
        title: lang === "svg" ? "Grafika SVG" : "Podgląd HTML",
        lang,
        code,
      };
    }
  }
  return null;
}

function CodeBlock({
  lang,
  code,
  onOpenArtifact,
}: {
  lang: string;
  code: string;
  onOpenArtifact?: (artifact: ArtifactItem) => void;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const canArtifact = Boolean(onOpenArtifact && code.length > 20);

  return (
    <div className="claude-code-block">
      <div className="claude-code-header">
        <span className="claude-code-lang">{lang}</span>
        <div className="claude-code-actions">
          {canArtifact && (
            <button
              type="button"
              className="claude-copy-btn is-artifact-trigger"
              onClick={() =>
                onOpenArtifact?.({
                  id: `${lang}-${code.length}`,
                  title: isPreviewableLang(lang)
                    ? `Podgląd ${lang.toUpperCase()}`
                    : `Fragment (${lang})`,
                  lang,
                  code,
                })
              }
            >
              <PanelRightOpen size={13} />
              <span>Otwórz w Artifacts</span>
            </button>
          )}
          <button type="button" className="claude-copy-btn" onClick={handleCopy}>
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? "Skopiowano" : "Kopiuj"}</span>
          </button>
        </div>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return tokens.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      return <code key={key}>{part.slice(1, -1)}</code>;
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length >= 2) {
      return <em key={key}>{part.slice(1, -1)}</em>;
    }
    return part.split("\n").map((line, lineIdx, arr) => (
      <span key={`${key}-${lineIdx}`}>
        {line}
        {lineIdx < arr.length - 1 ? <br /> : null}
      </span>
    ));
  });
}

export function MarkdownContent({
  content,
  onOpenArtifact,
}: {
  content: string;
  onOpenArtifact?: (artifact: ArtifactItem) => void;
}) {
  const blocks = content.split(/(```[\s\S]*?```)/g);
  return (
    <>
      {blocks.map((block, index) => {
        if (block.startsWith("```") && block.endsWith("```")) {
          const raw = block.slice(3, -3);
          const match = raw.match(/^([a-zA-Z0-9_+-]+)\n([\s\S]*)$/);
          const lang = match ? match[1] : "kod";
          const code = (match ? match[2] : raw).trim();
          return (
            <CodeBlock key={index} lang={lang} code={code} onOpenArtifact={onOpenArtifact} />
          );
        }

        const unclosedIdx = block.indexOf("```");
        if (index === blocks.length - 1 && unclosedIdx !== -1) {
          const before = block.slice(0, unclosedIdx);
          const partialBlock = block.slice(unclosedIdx + 3).replace(/^[a-zA-Z0-9_+-]+\n/, "");
          return (
            <span key={index}>
              {before ? renderInline(before, `pre-${index}`) : null}
              <div className="claude-code-block">
                <pre>
                  <code>{partialBlock}</code>
                </pre>
              </div>
            </span>
          );
        }

        return <span key={index}>{renderInline(block, `blk-${index}`)}</span>;
      })}
    </>
  );
}
