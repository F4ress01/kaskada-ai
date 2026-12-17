
export interface TestCaseResult {
  id: string;
  suite: string;
  name: string;
  status: "pass" | "fail";
  durationMs: number;
  error?: string;
}

export interface TestRunReport {
  status: "running" | "done" | "error";
  total: number;
  passed: number;
  failed: number;
  durationMs: number;
  cases: TestCaseResult[];
  logs: string[];
  errorMessage?: string;
}

/** Tekstowy zapis wyniku testów — do wklejenia w rozmowie z modelem. */
export function formatTestReport(report: TestRunReport): string {
  const header =
    report.status === "error"
      ? `Błąd: ${report.errorMessage}`
      : `Wynik: ${report.passed}/${report.total} zaliczonych (${report.durationMs} ms)`;
  const lines = report.cases.map(
    (c) => `${c.status === "pass" ? "✓" : "✕"} [${c.suite}] ${c.name}${c.error ? `\n  ${c.error}` : ""}`
  );
  return [header, ...lines, ...(report.logs.length ? ["--- Konsola ---", ...report.logs] : [])].join("\n");
}

export function isTestCode(lang: string, code: string): boolean {
  const l = lang.trim().toLowerCase();
  const isJsOrTs = ["js", "javascript", "ts", "typescript", "jsx", "tsx"].includes(l);
  if (!isJsOrTs) return false;
  return (
    /\b(describe|it|test|suite)\s*\(/.test(code) ||
    /\bexpect\s*\(/.test(code) ||
    /\bassert\s*\./.test(code) ||
    /from\s+["'](?:node:test|node:assert(?:\/strict)?|vitest|@jest\/globals)["']/.test(code)
  );
}

export async function transpileRunnableCode(
  lang: string,
  code: string
): Promise<{ js: string; error?: string }> {
  const l = lang.trim().toLowerCase();
  const isJsx = l === "jsx" || l === "tsx";
  const isTs = l === "ts" || l === "typescript" || l === "tsx";
  const transforms: Array<"typescript" | "jsx" | "imports"> = isJsx
    ? ["typescript", "jsx", "imports"]
    : isTs
      ? ["typescript", "imports"]
      : ["imports"];

  try {
    // Kompilator ładujemy dopiero przy pierwszym uruchomieniu kodu — nie obciąża startu aplikacji.
    const { transform } = await import("sucrase");
    const out = transform(code, { transforms });
    return { js: out.code };
  } catch (err) {
    return {
      js: "",
      error: err instanceof Error ? err.message : "Błąd kompilacji kodu TypeScript/JS.",
    };
  }
}

const TEST_HARNESS_RUNTIME = `
function deepEqual(a, b, seen = new WeakMap()) {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof RegExp && b instanceof RegExp) return a.source === b.source && a.flags === b.flags;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (seen.get(a) === b) return true;
  seen.set(a, b);
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!deepEqual(a[key], b[key], seen)) return false;
  }
  return true;
}

function fmt(val) {
  if (typeof val === "string") return JSON.stringify(val);
  if (typeof val === "function") return "[Function]";
  if (val instanceof Error) return val.name + ": " + val.message;
  try {
    const s = JSON.stringify(val);
    return s === undefined ? String(val) : s;
  } catch {
    return String(val);
  }
}

const assert = function assertOk(cond, msg) {
  if (!cond) throw new Error(msg || "Oczekiwano wartości prawdziwej (truthy)");
};
assert.ok = assert;
assert.equal = (actual, expected, msg) => {
  if (!Object.is(actual, expected) && actual != expected) {
    throw new Error(msg || ("Oczekiwano " + fmt(expected) + ", otrzymano " + fmt(actual)));
  }
};
assert.strictEqual = (actual, expected, msg) => {
  if (!Object.is(actual, expected)) {
    throw new Error(msg || ("Oczekiwano " + fmt(expected) + ", otrzymano " + fmt(actual)));
  }
};
assert.notStrictEqual = (actual, expected, msg) => {
  if (Object.is(actual, expected)) {
    throw new Error(msg || ("Oczekiwano wartości różnej od " + fmt(expected)));
  }
};
assert.deepEqual = (actual, expected, msg) => {
  if (!deepEqual(actual, expected)) {
    throw new Error(msg || ("Obiekty różnią się.\\nOczekiwano: " + fmt(expected) + "\\nOtrzymano: " + fmt(actual)));
  }
};
assert.deepStrictEqual = assert.deepEqual;
assert.match = (val, regex, msg) => {
  if (!regex.test(String(val))) {
    throw new Error(msg || ("Wartość " + fmt(val) + " nie pasuje do wzorca " + String(regex)));
  }
};
assert.throws = (fn, expected, msg) => {
  let threw = false;
  let caught;
  try { fn(); } catch (err) { threw = true; caught = err; }
  if (!threw) throw new Error(msg || "Oczekiwano rzucenia wyjątku, ale funkcja nie zgłosiła błędu.");
  if (expected instanceof RegExp && !expected.test(caught?.message || String(caught))) {
    throw new Error(msg || ("Błąd " + fmt(caught) + " nie pasuje do " + String(expected)));
  }
};
assert.rejects = async (fnOrPromise, expected, msg) => {
  let threw = false;
  let caught;
  try {
    await (typeof fnOrPromise === "function" ? fnOrPromise() : fnOrPromise);
  } catch (err) {
    threw = true;
    caught = err;
  }
  if (!threw) throw new Error(msg || "Oczekiwano odrzucenia Promise.");
  if (expected instanceof RegExp && !expected.test(caught?.message || String(caught))) {
    throw new Error(msg || ("Błąd " + fmt(caught) + " nie pasuje do " + String(expected)));
  }
};
assert.strict = assert;

function buildMatchers(actual, negated) {
  const check = (pass, message) => {
    const ok = negated ? !pass : pass;
    if (!ok) throw new Error(negated ? ("Nie oczekiwano: " + message) : message);
  };
  return {
    toBe(expected) {
      check(Object.is(actual, expected), "Oczekiwano " + fmt(expected) + ", otrzymano " + fmt(actual));
    },
    toEqual(expected) {
      check(deepEqual(actual, expected), "Oczekiwano " + fmt(expected) + ", otrzymano " + fmt(actual));
    },
    toStrictEqual(expected) {
      check(deepEqual(actual, expected), "Oczekiwano " + fmt(expected) + ", otrzymano " + fmt(actual));
    },
    toContain(item) {
      const has = Array.isArray(actual) || typeof actual === "string" ? actual.includes(item) : false;
      check(has, "Oczekiwano, że " + fmt(actual) + " zawiera " + fmt(item));
    },
    toMatch(pattern) {
      const rx = pattern instanceof RegExp ? pattern : new RegExp(String(pattern));
      check(rx.test(String(actual)), "Oczekiwano dopasowania " + fmt(actual) + " do " + String(rx));
    },
    toBeTruthy() {
      check(Boolean(actual), "Oczekiwano wartości truthy, otrzymano " + fmt(actual));
    },
    toBeFalsy() {
      check(!actual, "Oczekiwano wartości falsy, otrzymano " + fmt(actual));
    },
    toBeNull() {
      check(actual === null, "Oczekiwano null, otrzymano " + fmt(actual));
    },
    toBeUndefined() {
      check(actual === undefined, "Oczekiwano undefined, otrzymano " + fmt(actual));
    },
    toBeDefined() {
      check(actual !== undefined, "Oczekiwano wartości zdefiniowanej");
    },
    toBeGreaterThan(n) {
      check(actual > n, "Oczekiwano wartości > " + n + ", otrzymano " + fmt(actual));
    },
    toBeGreaterThanOrEqual(n) {
      check(actual >= n, "Oczekiwano wartości >= " + n + ", otrzymano " + fmt(actual));
    },
    toBeLessThan(n) {
      check(actual < n, "Oczekiwano wartości < " + n + ", otrzymano " + fmt(actual));
    },
    toBeLessThanOrEqual(n) {
      check(actual <= n, "Oczekiwano wartości <= " + n + ", otrzymano " + fmt(actual));
    },
    toBeCloseTo(n, digits = 2) {
      const diff = Math.abs(actual - n);
      check(diff < Math.pow(10, -digits) / 2, "Oczekiwano wartości bliskiej " + n + ", otrzymano " + fmt(actual));
    },
    toHaveLength(len) {
      const actualLen = actual && typeof actual.length === "number" ? actual.length : -1;
      check(actualLen === len, "Oczekiwano długości " + len + ", otrzymano " + actualLen);
    },
    toHaveProperty(key, val) {
      const has = actual !== null && typeof actual === "object" && key in actual;
      const valMatch = arguments.length >= 2 ? has && deepEqual(actual[key], val) : has;
      check(valMatch, "Oczekiwano właściwości " + fmt(key));
    },
    toThrow(expected) {
      let threw = false;
      let caught;
      try { actual(); } catch (err) { threw = true; caught = err; }
      const matches = expected
        ? (expected instanceof RegExp
            ? expected.test(caught?.message || String(caught))
            : String(caught?.message || caught).includes(String(expected)))
        : true;
      check(threw && matches, threw ? ("Nieoczekiwany komunikat błędu: " + fmt(caught)) : "Oczekiwano rzucenia wyjątku");
    },
  };
}

function expect(actual) {
  const api = buildMatchers(actual, false);
  api.not = buildMatchers(actual, true);
  api.resolves = new Proxy({}, {
    get(_, prop) {
      return async (...args) => {
        const val = await actual;
        return buildMatchers(val, false)[prop](...args);
      };
    },
  });
  api.rejects = new Proxy({}, {
    get(_, prop) {
      return async (...args) => {
        let caught;
        let rejected = false;
        try { await actual; } catch (e) { rejected = true; caught = e; }
        if (!rejected) throw new Error("Oczekiwano odrzucenia Promise.");
        if (prop === "toThrow") {
          return buildMatchers(() => { throw caught; }, false).toThrow(...args);
        }
        return buildMatchers(caught, false)[prop](...args);
      };
    },
  });
  return api;
}
`;

export function runTestsInSandbox(
  lang: string,
  code: string,
  onUpdate: (report: TestRunReport) => void,
  timeoutMs = 10_000
): () => void {
  let cancelled = false;
  let cancelRun: () => void = () => {};
  void transpileRunnableCode(lang, code).then((compiled) => {
    if (cancelled) return;
    cancelRun = runCompiledTests(compiled, onUpdate, timeoutMs);
  });
  return () => {
    cancelled = true;
    cancelRun();
  };
}

function runCompiledTests(
  compiled: { js: string; error?: string },
  onUpdate: (report: TestRunReport) => void,
  timeoutMs: number
): () => void {
  if (compiled.error) {
    onUpdate({
      status: "error",
      total: 0,
      passed: 0,
      failed: 0,
      durationMs: 0,
      cases: [],
      logs: [],
      errorMessage: `Błąd składni: ${compiled.error}`,
    });
    return () => {};
  }

  const initial: TestRunReport = {
    status: "running",
    total: 0,
    passed: 0,
    failed: 0,
    durationMs: 0,
    cases: [],
    logs: [],
  };
  onUpdate(initial);

  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.style.display = "none";

  let finished = false;
  let timer = 0;

  const cleanup = () => {
    window.clearTimeout(timer);
    window.removeEventListener("message", onMessage);
    frame.remove();
  };

  const onMessage = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow || finished) return;
    const msg = event.data as { type?: string; report?: TestRunReport };
    if (msg?.type === "test-report" && msg.report) {
      onUpdate(msg.report);
      if (msg.report.status !== "running") {
        finished = true;
        cleanup();
      }
    }
  };

  // Testy działają w Workerze wewnątrz iframe, więc pętla nieskończona nie zawiesza karty (iframe znika po limicie czasu).
  const workerSource = `
${TEST_HARNESS_RUNTIME}const logs = [];
const captureLog = (prefix) => (...args) => {
  logs.push(prefix + args.map((a) => (typeof a === "string" ? a : fmt(a))).join(" "));
};
console.log = captureLog("");
console.info = captureLog("");
console.warn = captureLog("[Ostrzeżenie] ");
console.error = captureLog("[Błąd] ");

const suiteStack = [];
const cases = [];
const beforeEachStack = [];
const afterEachStack = [];

function describe(name, fn) {
  suiteStack.push({ name: String(name), beforeEach: [], afterEach: [] });
  try { fn(); } finally { suiteStack.pop(); }
}
const suite = describe;

function beforeEach(fn) {
  if (suiteStack.length > 0) suiteStack[suiteStack.length - 1].beforeEach.push(fn);
  else beforeEachStack.push(fn);
}
function afterEach(fn) {
  if (suiteStack.length > 0) suiteStack[suiteStack.length - 1].afterEach.push(fn);
  else afterEachStack.push(fn);
}

function registerTest(name, fn) {
  const suiteName = suiteStack.map((s) => s.name).join(" / ") || "Testy ogólne";
  const bHooks = [...beforeEachStack, ...suiteStack.flatMap((s) => s.beforeEach)];
  const aHooks = [...suiteStack.flatMap((s) => s.afterEach), ...afterEachStack];
  cases.push({ id: "t-" + cases.length, suite: suiteName, name: String(name), fn, bHooks, aHooks });
}
const it = registerTest;
const test = registerTest;

const exports = {};
const module = { exports };
function require(mod) {
  if (mod === "node:test" || mod === "vitest" || mod === "@jest/globals") {
    return { describe, suite, it, test, expect, beforeEach, afterEach, assert };
  }
  if (mod === "node:assert" || mod === "node:assert/strict" || mod === "assert") {
    return assert;
  }
  throw new Error("Moduł '" + mod + "' nie jest dostępny w piaskownicy przeglądarki.");
}

self.addEventListener("message", async (event) => {
  const { compiledCode } = event.data || {};
  const runStart = performance.now();
  const report = {
    status: "running",
    total: 0,
    passed: 0,
    failed: 0,
    durationMs: 0,
    cases: [],
    logs,
  };
  try {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    await new AsyncFunction("describe", "suite", "it", "test", "expect", "assert", "beforeEach", "afterEach", "require", "exports", "module", compiledCode)(
      describe, suite, it, test, expect, assert, beforeEach, afterEach, require, exports, module
    );

    if (cases.length === 0) {
      // Jeśli kod zawierał same asercje expect()/assert bez bloków it/test, traktuj całość jako jeden test.
      report.total = 1;
      report.passed = 1;
      report.durationMs = Math.round(performance.now() - runStart);
      report.cases = [{ id: "t-0", suite: "Testy bezpośrednie", name: "Wykonanie asercji", status: "pass", durationMs: report.durationMs }];
      report.status = "done";
      self.postMessage({ type: "test-report", report });
      return;
    }

    report.total = cases.length;
    for (const tc of cases) {
      const t0 = performance.now();
      let status = "pass";
      let errorMsg;
      try {
        for (const hook of tc.bHooks) await hook();
        await tc.fn();
      } catch (err) {
        status = "fail";
        errorMsg = err && err.message ? err.message : String(err);
      } finally {
        try {
          for (const hook of tc.aHooks) await hook();
        } catch (hookErr) {
          if (status === "pass") {
            status = "fail";
            errorMsg = hookErr && hookErr.message ? hookErr.message : String(hookErr);
          }
        }
      }
      const dur = Math.round(performance.now() - t0);
      if (status === "pass") report.passed++;
      else report.failed++;
      report.cases.push({ id: tc.id, suite: tc.suite, name: tc.name, status, durationMs: dur, error: errorMsg });
      report.durationMs = Math.round(performance.now() - runStart);
      self.postMessage({ type: "test-report", report: { ...report, cases: [...report.cases], logs: [...logs] } });
    }

    report.status = "done";
    report.durationMs = Math.round(performance.now() - runStart);
    self.postMessage({ type: "test-report", report });
  } catch (err) {
    report.status = "error";
    report.durationMs = Math.round(performance.now() - runStart);
    report.errorMessage = err && err.message ? err.message : String(err);
    self.postMessage({ type: "test-report", report });
  }
}, { once: true });
`;
  const srcDoc = `<!doctype html><script>
addEventListener("message", (event) => {
  const { workerSource, compiledCode } = event.data;
  const fail = (text) => parent.postMessage({ type: "test-report", report: { status: "error", total: 0, passed: 0, failed: 0, durationMs: 0, cases: [], logs: [], errorMessage: text } }, "*");
  try {
    const worker = new Worker(URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" })));
    worker.onmessage = (e) => parent.postMessage(e.data, "*");
    worker.onerror = (e) => fail(e.message || "Błąd środowiska testów");
    worker.postMessage({ compiledCode });
  } catch (err) { fail(String(err)); }
}, { once: true });
<\/script>`;

  window.addEventListener("message", onMessage);
  frame.onload = () => {
    frame.contentWindow?.postMessage({ compiledCode: compiled.js, workerSource }, "*");
  };
  frame.srcdoc = srcDoc;
  timer = window.setTimeout(() => {
    if (finished) return;
    finished = true;
    cleanup();
    onUpdate({
      ...initial,
      status: "error",
      durationMs: timeoutMs,
      errorMessage: `Przekroczono limit czasu testów (${timeoutMs / 1000} s) — przerwano.`,
    });
  }, timeoutMs);

  document.body.appendChild(frame);

  return () => {
    if (!finished) {
      finished = true;
      cleanup();
    }
  };
}
