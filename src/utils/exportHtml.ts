import type { ChatMessage } from "../types";

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function inline(text: string): string {
  return esc(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" rel="noopener noreferrer">$1</a>');
}

/** Prosta konwersja Markdown → HTML na potrzeby udostępnianej kopii rozmowy (bez zewnętrznych bibliotek). */
export function markdownToHtml(md: string): string {
  const out: string[] = [];
  const parts = md.split(/(```[\s\S]*?```)/g);
  for (const part of parts) {
    if (part.startsWith("```") && part.endsWith("```")) {
      const body = part.slice(3, -3).replace(/^[A-Za-z0-9_+-]*\n/, "");
      out.push(`<pre><code>${esc(body.replace(/\n$/, ""))}</code></pre>`);
      continue;
    }
    const lines = part.split("\n");
    let list: "ul" | "ol" | null = null;
    let para: string[] = [];
    const flushPara = () => {
      if (para.length) out.push(`<p>${para.map(inline).join("<br>")}</p>`);
      para = [];
    };
    const closeList = () => {
      if (list) out.push(`</${list}>`);
      list = null;
    };
    for (const line of lines) {
      const h = /^(#{1,4})\s+(.*)$/.exec(line);
      const ul = /^\s*[-*+]\s+(.*)$/.exec(line);
      const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
      if (h) { flushPara(); closeList(); out.push(`<h${h[1].length + 1}>${inline(h[2])}</h${h[1].length + 1}>`); }
      else if (ul || ol) {
        flushPara();
        const kind = ul ? "ul" : "ol";
        if (list !== kind) { closeList(); out.push(`<${kind}>`); list = kind; }
        out.push(`<li>${inline((ul ?? ol)![1])}</li>`);
      } else if (/^>\s?/.test(line)) { flushPara(); closeList(); out.push(`<blockquote>${inline(line.replace(/^>\s?/, ""))}</blockquote>`); }
      else if (/^\s*\|.*\|\s*$/.test(line)) { flushPara(); closeList(); out.push(`<pre class="tbl">${esc(line)}</pre>`); }
      else if (line.trim() === "") { flushPara(); closeList(); }
      else { closeList(); para.push(line); }
    }
    flushPara();
    closeList();
  }
  return out.join("\n");
}

export function buildShareHtml(title: string, messages: ChatMessage[]): string {
  const body = messages
    .filter((m) => m.kind === "user" || m.kind === "assistant")
    .map((m) => {
      const who = m.kind === "user" ? "Ty" : m.meta?.modelName ?? "Asystent";
      return `<section class="${m.kind}"><div class="who">${esc(who)}</div>${markdownToHtml(m.content)}</section>`;
    })
    .join("\n");
  return `<!doctype html>
<html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
:root{color-scheme:light dark;--bg:#fbfaf8;--fg:#18191b;--mut:#6a6e75;--card:#fff;--bd:rgba(0,0,0,.1);--acc:#0f766e}
@media(prefers-color-scheme:dark){:root{--bg:#0d0e10;--fg:#e9eaec;--mut:#9ba0a8;--card:#17191d;--bd:rgba(255,255,255,.1);--acc:#4fd1c5}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.7 system-ui,sans-serif}
main{max-width:760px;margin:0 auto;padding:28px 18px 60px}
h1{font-size:1.5rem;margin:0 0 4px}.meta{color:var(--mut);font-size:.85rem;margin-bottom:24px}
section{margin:18px 0;padding:14px 18px;border-radius:16px;background:var(--card);border:1px solid var(--bd)}
section.user{border-left:3px solid var(--acc)}.who{font-size:.78rem;color:var(--mut);margin-bottom:4px}
pre{overflow:auto;padding:12px;border-radius:10px;background:rgba(127,127,127,.12);font-size:.85rem;line-height:1.5}
code{font-family:ui-monospace,monospace;background:rgba(127,127,127,.15);padding:1px 5px;border-radius:5px}pre code{background:none;padding:0}
blockquote{margin:8px 0;padding:2px 12px;border-left:3px solid var(--acc);color:var(--mut)}a{color:var(--acc)}
</style></head><body><main>
<h1>${esc(title)}</h1><div class="meta">Kopia rozmowy z Kaskada AI · ${esc(new Date().toLocaleDateString("pl-PL"))}</div>
${body}
</main></body></html>`;
}
