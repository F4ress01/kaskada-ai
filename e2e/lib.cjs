// Wspólne narzędzia testów e2e: serwer statycznego buildu (dist/) i pomocnicy.
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const root = path.join(__dirname, "..", "dist");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json" };

function serve() {
  const srv = http.createServer((q, r) => {
    let f = path.join(root, q.url.split("?")[0]);
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(root, "index.html");
    r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
    fs.createReadStream(f).pipe(r);
  }).listen(0);
  return srv;
}
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
const sse = (text) => {
  const d = (o) => `data: ${JSON.stringify(o)}\n\n`;
  return d({ choices: [{ delta: { content: text } }] }) + d({ choices: [{ delta: {}, finish_reason: "stop" }] });
};
async function newContext(browser, opts = {}, init = {}) {
  const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, ...opts });
  await c.addInitScript((extra) => {
    if (sessionStorage.getItem("s")) return;
    sessionStorage.setItem("s", "1");
    localStorage.setItem("cascade_ts_api_keys_v2", JSON.stringify({ openai: "sk-test-123456" }));
    for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
  }, init);
  return c;
}
module.exports = { chromium, serve, CORS, sse, newContext };
