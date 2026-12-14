export type SyntaxTokenType =
  | "keyword"
  | "string"
  | "comment"
  | "number"
  | "tag"
  | "attr"
  | "operator"
  | "function"
  | "plain";

export interface SyntaxToken {
  type: SyntaxTokenType;
  text: string;
}

const JS_TS_KEYWORDS = new Set([
  "abstract", "as", "async", "await", "break", "case", "catch", "class",
  "const", "continue", "debugger", "default", "delete", "do", "else", "enum",
  "export", "extends", "false", "finally", "for", "from", "function", "if",
  "implements", "import", "in", "instanceof", "interface", "let", "new",
  "null", "of", "package", "private", "protected", "public", "readonly",
  "return", "static", "super", "switch", "this", "throw", "true", "try",
  "type", "typeof", "undefined", "var", "void", "while", "with", "yield",
  "satisfies", "keyof", "infer", "declare", "namespace", "module",
]);

const PY_KEYWORDS = new Set([
  "and", "as", "assert", "async", "await", "break", "class", "continue",
  "def", "del", "elif", "else", "except", "False", "finally", "for", "from",
  "global", "if", "import", "in", "is", "lambda", "None", "nonlocal", "not",
  "or", "pass", "raise", "return", "True", "try", "while", "with", "yield",
  "match", "case",
]);

const BASH_SQL_KEYWORDS = new Set([
  "if", "then", "else", "elif", "fi", "for", "while", "do", "done", "case",
  "esac", "in", "function", "export", "local", "return", "exit", "echo",
  "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET",
  "DELETE", "CREATE", "TABLE", "ALTER", "DROP", "JOIN", "LEFT", "RIGHT",
  "INNER", "ON", "GROUP", "BY", "ORDER", "LIMIT", "AS", "AND", "OR", "NOT",
  "NULL", "PRIMARY", "KEY", "DEFAULT", "select", "from", "where", "insert",
  "into", "values", "update", "set", "delete", "create", "table", "join",
  "on", "group", "by", "order", "limit", "as", "and", "or", "not", "null",
]);

function pushToken(tokens: SyntaxToken[], type: SyntaxTokenType, text: string) {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.type === type) {
    last.text += text;
  } else {
    tokens.push({ type, text });
  }
}

function normalizeLang(lang: string): string {
  const l = lang.trim().toLowerCase();
  if (l === "ts" || l === "tsx" || l === "typescript") return "ts";
  if (l === "js" || l === "jsx" || l === "javascript" || l === "mjs" || l === "cjs") return "js";
  if (l === "json" || l === "jsonc") return "json";
  if (l === "html" || l === "htm" || l === "xml" || l === "svg") return "html";
  if (l === "css" || l === "scss") return "css";
  if (l === "py" || l === "python") return "py";
  if (l === "bash" || l === "sh" || l === "shell" || l === "zsh" || l === "sql") return "shell";
  return "plain";
}

function readQuoted(code: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < code.length) {
    if (code[i] === "\\" && i + 1 < code.length) {
      i += 2;
      continue;
    }
    if (code[i] === quote) {
      return i + 1;
    }
    if (quote !== "`" && code[i] === "\n") {
      return i;
    }
    i++;
  }
  return code.length;
}

function tokenizeHtml(code: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  let i = 0;

  while (i < code.length) {
    if (code.startsWith("<!--", i)) {
      const end = code.indexOf("-->", i + 4);
      const next = end === -1 ? code.length : end + 3;
      pushToken(tokens, "comment", code.slice(i, next));
      i = next;
      continue;
    }

    if (code[i] === "<") {
      const tagStart = i;
      i++;
      if (code[i] === "/" || code[i] === "!") {
        i++;
      }
      const nameStart = i;
      while (i < code.length && /[a-zA-Z0-9_:-]/.test(code[i])) i++;
      if (i === nameStart) {
        pushToken(tokens, "plain", code.slice(tagStart, i));
        continue;
      }
      pushToken(tokens, "operator", code.slice(tagStart, nameStart));
      pushToken(tokens, "tag", code.slice(nameStart, i));

      while (i < code.length && code[i] !== ">") {
        if (/\s/.test(code[i])) {
          const wsStart = i;
          while (i < code.length && /\s/.test(code[i])) i++;
          pushToken(tokens, "plain", code.slice(wsStart, i));
          continue;
        }
        if (code[i] === '"' || code[i] === "'") {
          const next = readQuoted(code, i, code[i]);
          pushToken(tokens, "string", code.slice(i, next));
          i = next;
          continue;
        }
        if (/[a-zA-Z0-9_:@.-]/.test(code[i])) {
          const attrStart = i;
          while (i < code.length && /[a-zA-Z0-9_:@.-]/.test(code[i])) i++;
          pushToken(tokens, "attr", code.slice(attrStart, i));
          continue;
        }
        pushToken(tokens, "operator", code[i]);
        i++;
      }

      if (i < code.length && code[i] === ">") {
        pushToken(tokens, "operator", ">");
        i++;
      }
      continue;
    }

    const nextTag = code.indexOf("<", i);
    const end = nextTag === -1 ? code.length : nextTag;
    pushToken(tokens, "plain", code.slice(i, end));
    i = end;
  }

  return tokens;
}

function tokenizeCss(code: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  let i = 0;

  while (i < code.length) {
    if (code.startsWith("/*", i)) {
      const end = code.indexOf("*/", i + 2);
      const next = end === -1 ? code.length : end + 2;
      pushToken(tokens, "comment", code.slice(i, next));
      i = next;
      continue;
    }
    if (code[i] === '"' || code[i] === "'") {
      const next = readQuoted(code, i, code[i]);
      pushToken(tokens, "string", code.slice(i, next));
      i = next;
      continue;
    }
    if (code[i] === "@" || code[i] === "." || code[i] === "#") {
      const start = i;
      i++;
      while (i < code.length && /[a-zA-Z0-9_-]/.test(code[i])) i++;
      const text = code.slice(start, i);
      if (code[start] === "@") pushToken(tokens, "keyword", text);
      else if (code[start] === "#" && /^#[0-9a-fA-F]{3,8}$/.test(text)) pushToken(tokens, "number", text);
      else pushToken(tokens, "tag", text);
      continue;
    }
    if (/[0-9]/.test(code[i])) {
      const start = i;
      while (i < code.length && /[0-9.%a-zA-Z]/.test(code[i])) i++;
      pushToken(tokens, "number", code.slice(start, i));
      continue;
    }
    if (/[a-zA-Z_-]/.test(code[i])) {
      const start = i;
      while (i < code.length && /[a-zA-Z0-9_-]/.test(code[i])) i++;
      let j = i;
      while (j < code.length && code[j] === " ") j++;
      if (code[j] === ":") {
        pushToken(tokens, "attr", code.slice(start, i));
      } else {
        pushToken(tokens, "plain", code.slice(start, i));
      }
      continue;
    }
    if ("{}:;,()".includes(code[i])) {
      pushToken(tokens, "operator", code[i]);
      i++;
      continue;
    }
    pushToken(tokens, "plain", code[i]);
    i++;
  }

  return tokens;
}

export function tokenizeCode(code: string, lang: string): SyntaxToken[] {
  const mode = normalizeLang(lang);
  if (!code || mode === "plain") {
    return code ? [{ type: "plain", text: code }] : [];
  }
  if (mode === "html") return tokenizeHtml(code);
  if (mode === "css") return tokenizeCss(code);

  const tokens: SyntaxToken[] = [];
  const keywords =
    mode === "py"
      ? PY_KEYWORDS
      : mode === "shell"
        ? BASH_SQL_KEYWORDS
        : mode === "json"
          ? new Set(["true", "false", "null"])
          : JS_TS_KEYWORDS;

  let i = 0;
  while (i < code.length) {
    const ch = code[i];

    // Comments
    if ((mode === "js" || mode === "ts" || mode === "json") && code.startsWith("//", i)) {
      const nl = code.indexOf("\n", i + 2);
      const next = nl === -1 ? code.length : nl;
      pushToken(tokens, "comment", code.slice(i, next));
      i = next;
      continue;
    }
    if ((mode === "js" || mode === "ts" || mode === "json") && code.startsWith("/*", i)) {
      const end = code.indexOf("*/", i + 2);
      const next = end === -1 ? code.length : end + 2;
      pushToken(tokens, "comment", code.slice(i, next));
      i = next;
      continue;
    }
    if ((mode === "py" || mode === "shell") && (ch === "#" || code.startsWith("--", i))) {
      const nl = code.indexOf("\n", i + 1);
      const next = nl === -1 ? code.length : nl;
      pushToken(tokens, "comment", code.slice(i, next));
      i = next;
      continue;
    }

    // Strings
    if (ch === '"' || ch === "'" || (ch === "`" && mode !== "json" && mode !== "py")) {
      const next = readQuoted(code, i, ch);
      const text = code.slice(i, next);
      if (mode === "json") {
        let j = next;
        while (j < code.length && (code[j] === " " || code[j] === "\t")) j++;
        pushToken(tokens, code[j] === ":" ? "attr" : "string", text);
      } else {
        pushToken(tokens, "string", text);
      }
      i = next;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[a-zA-Z0-9_$]/.test(code[i - 1]))) {
      const start = i;
      while (i < code.length && /[0-9a-fA-FxXoObBn._]/.test(code[i])) i++;
      pushToken(tokens, "number", code.slice(start, i));
      continue;
    }

    // Identifiers & keywords
    if (/[a-zA-Z_$]/.test(ch)) {
      const start = i;
      while (i < code.length && /[a-zA-Z0-9_$]/.test(code[i])) i++;
      const word = code.slice(start, i);

      if (keywords.has(word)) {
        pushToken(tokens, "keyword", word);
      } else {
        let j = i;
        while (j < code.length && code[j] === " ") j++;
        if (code[j] === "(") {
          pushToken(tokens, "function", word);
        } else if (/^[A-Z][a-zA-Z0-9_]*$/.test(word)) {
          pushToken(tokens, "tag", word);
        } else {
          pushToken(tokens, "plain", word);
        }
      }
      continue;
    }

    // Operators & punctuation
    if ("=+-*/<>!&|?:{}[]().,;".includes(ch)) {
      pushToken(tokens, "operator", ch);
      i++;
      continue;
    }

    // Whitespace or anything else
    const start = i;
    while (
      i < code.length &&
      !/[a-zA-Z0-9_$"'`/#=+\-*/<>!&|?:{}[\]().,;]/.test(code[i])
    ) {
      i++;
    }
    if (i === start) i++;
    pushToken(tokens, "plain", code.slice(start, i));
  }

  return tokens;
}
