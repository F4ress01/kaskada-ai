import { Fragment, useState, type ReactNode } from "react";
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
    <div className="code-block">
      <div className="code-block-head">
        <span className="code-block-lang font-mono">{lang}</span>
        <div className="code-block-actions">
          {canArtifact && (
            <button
              type="button"
              className="code-action-btn is-accent"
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
              <span>Podgląd</span>
            </button>
          )}
          <button type="button" className="code-action-btn" onClick={handleCopy}>
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? "Skopiowano" : "Kopiuj"}</span>
          </button>
        </div>
      </div>
      <pre>
        <code className="font-mono">{code}</code>
      </pre>
    </div>
  );
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const tokens = text.split(
    /(`[^`]+`|\*\*[^*]+\*\*|~~[^~]+~~|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g
  );
  return tokens.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      return (
        <code key={key} className="md-inline-code font-mono">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("~~") && part.endsWith("~~") && part.length >= 4) {
      return <del key={key}>{part.slice(2, -2)}</del>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length >= 2) {
      return <em key={key}>{part.slice(1, -1)}</em>;
    }
    const linkMatch = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      const [, label, href] = linkMatch;
      if (isSafeHttpUrl(href)) {
        return (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer" className="md-link">
            {label}
          </a>
        );
      }
      return <Fragment key={key}>{label}</Fragment>;
    }
    return <Fragment key={key}>{part}</Fragment>;
  });
}

function parseTableRow(line: string): string[] {
  const cleaned = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return cleaned.split("|").map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  const cells = parseTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function renderMarkdownTextBlock(text: string, keyPrefix: string): ReactNode {
  const lines = text.split("\n");
  const elements: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Markdown Table
    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = parseTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
        rows.push(parseTableRow(lines[i]));
        i++;
      }
      elements.push(
        <div key={`${keyPrefix}-tbl-${i}`} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx}>{renderInline(h, `${keyPrefix}-th-${i}-${hIdx}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_, cIdx) => (
                    <td key={cIdx}>
                      {renderInline(row[cIdx] ?? "", `${keyPrefix}-td-${i}-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Headings (# to ####)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = renderInline(headingMatch[2], `${keyPrefix}-h-${i}`);
      if (level === 1) elements.push(<h2 key={`${keyPrefix}-h-${i}`} className="md-h1">{content}</h2>);
      else if (level === 2) elements.push(<h3 key={`${keyPrefix}-h-${i}`} className="md-h2">{content}</h3>);
      else if (level === 3) elements.push(<h4 key={`${keyPrefix}-h-${i}`} className="md-h3">{content}</h4>);
      else elements.push(<h5 key={`${keyPrefix}-h-${i}`} className="md-h4">{content}</h5>);
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      elements.push(<hr key={`${keyPrefix}-hr-${i}`} className="md-hr" />);
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      elements.push(
        <blockquote key={`${keyPrefix}-bq-${i}`} className="md-quote">
          {quoteLines.map((ql, qIdx) => (
            <p key={qIdx}>{renderInline(ql, `${keyPrefix}-bq-${i}-${qIdx}`)}</p>
          ))}
        </blockquote>
      );
      continue;
    }

    // Unordered & Task Lists
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
        i++;
      }
      elements.push(
        <ul key={`${keyPrefix}-ul-${i}`} className="md-list">
          {items.map((item, lIdx) => {
            const taskMatch = item.match(/^\[([ xX])\]\s+(.+)$/);
            if (taskMatch) {
              const checked = taskMatch[1].toLowerCase() === "x";
              return (
                <li key={lIdx} className="md-task-item">
                  <input type="checkbox" checked={checked} readOnly aria-label="Zadanie" />
                  <span>{renderInline(taskMatch[2], `${keyPrefix}-ul-${i}-${lIdx}`)}</span>
                </li>
              );
            }
            return <li key={lIdx}>{renderInline(item, `${keyPrefix}-ul-${i}-${lIdx}`)}</li>;
          })}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i++;
      }
      elements.push(
        <ol key={`${keyPrefix}-ol-${i}`} className="md-list md-list-ordered">
          {items.map((item, lIdx) => (
            <li key={lIdx}>{renderInline(item, `${keyPrefix}-ol-${i}-${lIdx}`)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,4}\s+|[-*+]\s+|\d+\.\s+|>\s?|-{3,}$|\*{3,}$|_{3,}$)/.test(lines[i].trim()) &&
      !(
        lines[i].trim().includes("|") &&
        i + 1 < lines.length &&
        isTableSeparator(lines[i + 1])
      )
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    elements.push(
      <p key={`${keyPrefix}-p-${i}`} className="md-para">
        {paraLines.map((pl, pIdx) => (
          <Fragment key={pIdx}>
            {renderInline(pl, `${keyPrefix}-p-${i}-${pIdx}`)}
            {pIdx < paraLines.length - 1 ? <br /> : null}
          </Fragment>
        ))}
      </p>
    );
  }

  return elements;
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
    <div className="md-root">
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
            <Fragment key={index}>
              {before ? renderMarkdownTextBlock(before, `pre-${index}`) : null}
              <div className="code-block">
                <pre>
                  <code className="font-mono">{partialBlock}</code>
                </pre>
              </div>
            </Fragment>
          );
        }

        return <Fragment key={index}>{renderMarkdownTextBlock(block, `blk-${index}`)}</Fragment>;
      })}
    </div>
  );
}
