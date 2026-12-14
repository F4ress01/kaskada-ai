/**
 * Uruchamia kod od modelu w iframe z sandbox="allow-scripts" (obce źródło),
 * więc nie ma on dostępu do localStorage, IndexedDB ani ciasteczek aplikacji.
 * Sam kod działa w Workerze, żeby dało się przerwać pętlę nieskończoną.
 */
const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/";
const MAX_OUTPUT = 20_000;

export type SandboxLanguage = "javascript" | "python";

const WORKER_SOURCE = `
const send = (type, text) => self.postMessage({ type, text });
const show = (v) => {
  if (typeof v === "string") return v;
  try { return JSON.stringify(v) ?? String(v); } catch { return String(v); }
};
self.onmessage = async (event) => {
  const { language, code, pyodideUrl } = event.data;
  try {
    if (language === "python") {
      importScripts(pyodideUrl + "pyodide.js");
      const py = await self.loadPyodide({ indexURL: pyodideUrl });
      py.setStdout({ batched: (m) => send("log", m) });
      py.setStderr({ batched: (m) => send("log", "[Błąd] " + m) });
      send("ready", "");
      const result = await py.runPythonAsync(code);
      send("done", result === undefined ? "" : String(result));
    } else {
      const log = (prefix) => (...args) => send("log", prefix + args.map(show).join(" "));
      self.console = { log: log(""), info: log(""), debug: log(""), error: log("[Błąd] "), warn: log("[Ostrzeżenie] ") };
      send("ready", "");
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      const result = await new AsyncFunction(code)();
      send("done", result === undefined ? "" : show(result));
    }
  } catch (err) {
    send("fail", err && err.message ? err.message : String(err));
  }
};
`;

const FRAME_SOURCE = `<!doctype html><script>
addEventListener("message", (event) => {
  const { workerSource, job } = event.data;
  const worker = new Worker(URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" })));
  worker.onmessage = (e) => parent.postMessage(e.data, "*");
  worker.onerror = (e) => parent.postMessage({ type: "fail", text: e.message || "Błąd środowiska" }, "*");
  worker.postMessage(job);
}, { once: true });
<\/script>`;

export function runInSandbox(
  language: SandboxLanguage,
  code: string,
  onOutput: (text: string) => void,
  timeoutMs = 10_000,
  loadTimeoutMs = 60_000
): Promise<void> {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.style.display = "none";
    let output = "";
    let timer = 0;

    const append = (line: string) => {
      if (output.length >= MAX_OUTPUT) return;
      output = `${output}${output ? "\n" : ""}${line}`.slice(0, MAX_OUTPUT);
      onOutput(output);
    };
    const finish = (lastLine?: string) => {
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      frame.remove();
      if (lastLine) append(lastLine);
      if (!output) onOutput("(Wykonano pomyślnie bez wyników w konsoli)");
      resolve();
    };
    const arm = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => finish(`[Błąd] Przekroczono limit ${ms / 1000} s — przerwano.`), ms);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      const { type, text } = (event.data || {}) as { type?: string; text?: string };
      if (type === "ready") arm(timeoutMs);
      else if (type === "log") append(String(text));
      else if (type === "done") finish(text || undefined);
      else if (type === "fail") finish(`Błąd wykonania: ${text}`);
    };

    window.addEventListener("message", onMessage);
    frame.onload = () => {
      frame.contentWindow?.postMessage(
        { workerSource: WORKER_SOURCE, job: { language, code, pyodideUrl: PYODIDE_URL } },
        "*"
      );
    };
    frame.srcdoc = FRAME_SOURCE;
    arm(loadTimeoutMs);
    document.body.appendChild(frame);
  });
}
