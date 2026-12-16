import { useState, Fragment, useMemo } from "react";
import { Play, Terminal, X, Check, Copy, PanelRightOpen, Loader2, FlaskConical } from "lucide-react";
import type { ArtifactItem } from "../types";
import { runInSandbox } from "../services/sandbox";
import { isTestCode, runTestsInSandbox, transpileRunnableCode, type TestRunReport } from "../services/testRunner";
import { GitHubActionCard } from "./GitHubActionCard";
import { GitHubBatchBar } from "./GitHubBatchBar";
import { extractBatchGitHubWrites, tryParseGitHubAction } from "../utils/githubActions";
import { tokenizeCode } from "../utils/syntaxHighlight";

function HighlightedCode({ code, lang }: { code: string; lang: string }) {
  const tokens = tokenizeCode(code, lang);
  return (
    <code className="font-mono">
      {tokens.map((tok, i) =>
        tok.type === "plain" ? (
          <Fragment key={i}>{tok.text}</Fragment>
        ) : (
          <span key={i} className={`tok-${tok.type}`}>
            {tok.text}
          </span>
        )
      )}
    </code>
  );
}

export function isPreviewableLang(lang: string): boolean {
  const l = lang.toLowerCase();
  return l === "html" || l === "svg" || l === "htm";
}

export function isRunnableLang(lang: string): boolean {
  const l = lang.toLowerCase();
  return l === "python" || l === "py" || l === "javascript" || l === "js" || l === "ts" || l === "typescript";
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

export { tryParseGitHubAction };

interface CodeBlockProps {
  lang: string;
  code: string;
  messageId?: string;
  onOpenArtifact?: (artifact: ArtifactItem) => void;
  onOpenGithubModal?: () => void;
}

function CodeBlock({ lang, code, messageId, onOpenArtifact, onOpenGithubModal }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState<string | null>(null);

  const githubAction = tryParseGitHubAction(lang, code);
  if (githubAction) {
    return (
      <GitHubActionCard
        payload={githubAction}
        rawJson={code}
        messageId={messageId}
        onOpenConnectModal={onOpenGithubModal}
      />
    );
  }

  const l = lang.toLowerCase();
  const canPreview = isPreviewableLang(l);
  const isTest = isTestCode(l, code);
  const canRun = isRunnableLang(l) || l === "tsx" || l === "jsx";
  const canArtifact = Boolean(onOpenArtifact && (canPreview || isTest || code.length > 20));

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  const formatReportText = (report: TestRunReport) => {
    const header =
      report.status === "error"
        ? `Błąd: ${report.errorMessage}`
        : `Wynik: ${report.passed}/${report.total} zaliczonych (${report.durationMs} ms)`;
    const lines = report.cases.map(
      (c) => `${c.status === "pass" ? "✓" : "✕"} [${c.suite}] ${c.name}${c.error ? `\n  ${c.error}` : ""}`
    );
    return [header, ...lines, ...(report.logs.length ? ["--- Konsola ---", ...report.logs] : [])].join("\n");
  };

  const handleRunTests = () => {
    if (onOpenArtifact) {
      onOpenArtifact({
        id: `test-${l}-${code.length}`,
        title: "Testy w przeglądarce",
        lang: l,
        code,
        mode: "test",
      });
      return;
    }
    if (running) return;
    setRunning(true);
    setOutput("Uruchamianie testów...");
    runTestsInSandbox(l, code, (report) => {
      setOutput(formatReportText(report));
      if (report.status !== "running") {
        setRunning(false);
      }
    });
  };

  const handleRun = async () => {
    if (running) return;
    setRunning(true);
    setOutput("");

    try {
      if (l === "python" || l === "py") {
        await runInSandbox("python", code, setOutput);
      } else {
        const compiled = await transpileRunnableCode(l, code);
        if (compiled.error) {
          setOutput(`Błąd kompilacji: ${compiled.error}`);
        } else {
          await runInSandbox("javascript", compiled.js, setOutput);
        }
      }
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="code-block">
      <div className="code-block-head">
        <span className="code-block-lang font-mono">{lang}</span>
        <div className="code-block-actions">
          {isTest && (
            <button
              type="button"
              className="code-action-btn is-accent"
              onClick={handleRunTests}
              title="Uruchom testy w panelu podglądu jak stronę HTML"
            >
              <FlaskConical size={13} />
              <span>Uruchom testy</span>
            </button>
          )}
          {canRun && !isTest && (
            <button
              type="button"
              className="code-action-btn is-accent"
              onClick={() => void handleRun()}
              disabled={running}
              title="Uruchom kod w przeglądarce"
            >
              {running ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
              <span>{running ? "Uruchamianie..." : "Uruchom"}</span>
            </button>
          )}
          {canArtifact && !isTest && (
            <button
              type="button"
              className="code-action-btn"
              onClick={() =>
                onOpenArtifact?.({
                  id: `${lang}-${code.length}`,
                  title: canPreview ? `Podgląd ${lang.toUpperCase()}` : `Fragment (${lang})`,
                  lang,
                  code,
                  mode: canPreview ? "preview" : "code",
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
        <HighlightedCode code={code} lang={lang} />
      </pre>

      {output !== null && (
        <div className="code-output-box">
          <div className="code-output-head">
            <Terminal size={12} />
            <span>Wynik wykonania ({lang}):</span>
            <button
              type="button"
              className="icon-btn-xs"
              onClick={() => setOutput(null)}
              aria-label="Zamknij wynik"
            >
              <X size={12} />
            </button>
          </div>
          <pre className="code-output-pre font-mono">
            <code>{output}</code>
          </pre>
        </div>
      )}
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

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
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

function renderMarkdownTextBlock(text: string, keyPrefix: string): React.ReactNode {
  const lines = text.split("\n");
  const elements: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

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

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      elements.push(<hr key={`${keyPrefix}-hr-${i}`} className="md-hr" />);
      i++;
      continue;
    }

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
  messageId,
  onOpenArtifact,
  onOpenGithubModal,
}: {
  content: string;
  messageId?: string;
  onOpenArtifact?: (artifact: ArtifactItem) => void;
  onOpenGithubModal?: () => void;
}) {
  const blocks = content.split(/(```[\s\S]*?```)/g);
  const lastBlock = blocks[blocks.length - 1] ?? "";
  const hasUnclosedFence = lastBlock.includes("```") && !(lastBlock.startsWith("```") && lastBlock.endsWith("```"));
  const batchWrites = useMemo(
    () => (hasUnclosedFence ? [] : extractBatchGitHubWrites(content)),
    [content, hasUnclosedFence]
  );

  return (
    <div className="md-root">
      {blocks.map((block, index) => {
        if (block.startsWith("```") && block.endsWith("```")) {
          const raw = block.slice(3, -3);
          const match = raw.match(/^([a-zA-Z0-9_+-]+)\n([\s\S]*)$/);
          const lang = match ? match[1] : "kod";
          const code = (match ? match[2] : raw).trim();
          return (
            <CodeBlock
              key={index}
              lang={lang}
              code={code}
              messageId={messageId}
              onOpenArtifact={onOpenArtifact}
              onOpenGithubModal={onOpenGithubModal}
            />
          );
        }

        const unclosedIdx = block.indexOf("```");
        if (index === blocks.length - 1 && unclosedIdx !== -1) {
          const before = block.slice(0, unclosedIdx);
          const rawPartial = block.slice(unclosedIdx + 3);
          const partialMatch = rawPartial.match(/^([a-zA-Z0-9_+-]+)\n([\s\S]*)$/);
          const partialLang = partialMatch ? partialMatch[1] : "kod";
          const partialBlock = partialMatch ? partialMatch[2] : rawPartial;
          return (
            <Fragment key={index}>
              {before ? renderMarkdownTextBlock(before, `pre-${index}`) : null}
              <div className="code-block">
                <pre>
                  <HighlightedCode code={partialBlock} lang={partialLang} />
                </pre>
              </div>
            </Fragment>
          );
        }

        return <Fragment key={index}>{renderMarkdownTextBlock(block, `blk-${index}`)}</Fragment>;
      })}

      {batchWrites.length >= 2 && (
        <GitHubBatchBar
          items={batchWrites}
          messageId={messageId}
          onOpenConnectModal={onOpenGithubModal}
        />
      )}
    </div>
  );
}
