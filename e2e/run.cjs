// Uruchomienie: bun run build && node e2e/run.cjs  (wymaga pakietu playwright w e2e/node_modules)
const assert = require("node:assert/strict");
const { chromium, serve, CORS, sse, newContext } = require("./lib.cjs");

const blk = (o) => "```github-action\n" + JSON.stringify(o) + "\n```\n";
const scenarios = {
  // Tryb agenta: pierwsza odpowiedź ma zły test -> aplikacja sama go uruchamia i prosi o poprawkę.
  async agent(b, base) {
    const c = await newContext(b, {}, { kaskada_agent_v1: "1", kaskada_web_search_v1: "1" });
    let n = 0; const bodies = [];
    await c.route("**/*", (r) => {
      const u = new URL(r.request().url());
      if (u.hostname === "localhost") return r.continue();
      if (/wikipedia\.org/.test(u.host)) return r.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify({ query: { pages: { 1: { title: "Kaskada", fullurl: "https://pl.wikipedia.org/wiki/Kaskada", extract: "Kaskada to wodospad.", index: 1 } } } }) });
      if (u.host === "api.duckduckgo.com") return r.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/json" }, body: "{}" });
      if (u.host !== "api.openai.com") return r.abort();
      if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: CORS });
      bodies.push(r.request().postData() || ""); n++;
      const bad = "```js\ntest('plus',()=>{expect(1+1).toBe(3)})\n```", good = "```js\ntest('plus',()=>{expect(1+1).toBe(2)})\n```";
      r.fulfill({ status: 200, headers: { ...CORS, "content-type": "text/event-stream" }, body: sse(n === 1 ? "Wersja 1\n" + bad : "Wersja poprawiona\n" + good) });
    });
    const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(base); await p.fill("textarea", "Napisz test dodawania"); await p.keyboard.press("Enter");
    await p.getByText("Wersja poprawiona").first().waitFor({ timeout: 30000 });
    assert.equal(n, 2, "dokładnie dwa żądania do modelu");
    assert.ok(await p.getByText("Automatycznie uruchomiłem").count() >= 1, "wiadomość z wynikiem testów");
    assert.ok(/TRYB AGENTA/.test(bodies[0]), "prompt agenta");
    assert.ok(/WYNIKI WYSZUKIWANIA/.test(bodies[0]), "kontekst wyszukiwania");
    assert.deepEqual(errs.filter((e) => !/sandboxed/.test(e)), []);
    await c.close();
  },
  // Gałąź rozmowy + klawiatura w menu.
  async branch(b, base) {
    const c = await newContext(b); let n = 0;
    await c.route("**/*", (r) => {
      const u = new URL(r.request().url());
      if (u.hostname === "localhost") return r.continue();
      if (u.host !== "api.openai.com") return r.abort();
      if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: CORS });
      n++; r.fulfill({ status: 200, headers: { ...CORS, "content-type": "text/event-stream" }, body: sse("Odpowiedź " + n) });
    });
    const p = await c.newPage(); await p.goto(base);
    for (const [i, t] of ["Pierwsze", "Drugie"].entries()) {
      await p.fill("textarea", t); await p.keyboard.press("Enter");
      await p.waitForFunction((k) => document.querySelectorAll(".k-prose").length >= k && !document.querySelector(".k-prose.is-streaming"), i + 1);
      await p.waitForTimeout(900);
    }
    await p.locator("button[aria-label='Rozgałęź rozmowę']").first().click();
    await p.waitForTimeout(500);
    const rows = await p.locator(".k-thread-row").allInnerTexts();
    assert.equal(rows.length, 2, "oryginał + gałąź");
    assert.ok(await p.locator(".k-branch-link").count() === 1, "link do rozmowy źródłowej");
    assert.equal(await p.locator(".k-thread-row.is-branch").count(), 1, "gałąź wcięta pod rodzicem");
    await p.click(".k-plus button");
    await p.waitForTimeout(200);
    assert.ok(await p.locator(".k-plus-menu [role=menuitem]").count() >= 5, "role menuitem");
    const first = await p.evaluate(() => document.activeElement && document.activeElement.className);
    assert.match(first, /k-menu-item/, "fokus na pierwszej pozycji");
    await p.keyboard.press("ArrowDown");
    await p.keyboard.press("Escape"); await p.waitForTimeout(200);
    assert.equal(await p.locator(".k-plus-menu").count(), 0, "Esc zamyka menu");
    await c.close();
  },
  // Jedna karta zadania -> jedno zatwierdzenie -> gałąź, commity i PR, potem sprawdzenie CI.
  async task(b, base) {
    const reply = "Dodałem moduł.\n\n" + blk({ action: "edit_file", repo: "o/r", path: "src/a.js", content: "const a = 2;\n", message: "Zmień a" }) + blk({ action: "create_file", repo: "o/r", path: "src/b.js", content: "export const b = 1;\n", message: "Dodaj b" });
    const c = await newContext(b, {}, { kaskada_github_token: "ghp_test" }); const log = [];
    await c.route("**/*", async (r) => {
      const u = new URL(r.request().url()), m = r.request().method();
      if (u.hostname === "localhost") return r.continue();
      if (m === "OPTIONS") return r.fulfill({ status: 204, headers: CORS });
      const j = (s, o) => r.fulfill({ status: s, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify(o) });
      if (u.host === "api.openai.com") return r.fulfill({ status: 200, headers: { ...CORS, "content-type": "text/event-stream" }, body: sse(reply) });
      if (u.host === "api.github.com") {
        log.push(m + " " + u.pathname);
        if (u.pathname === "/repos/o/r") return j(200, { default_branch: "main" });
        if (/git\/ref\/heads\/main$/.test(u.pathname)) return j(200, { object: { sha: "abc" } });
        if (/git\/ref\/heads\//.test(u.pathname)) return j(404, {});
        if (u.pathname.endsWith("/git/refs")) return j(201, { ref: "refs/heads/x" });
        if (/contents\/src\/a\.js/.test(u.pathname) && m === "GET") return j(200, { encoding: "base64", content: Buffer.from("const a = 1;\n").toString("base64"), sha: "s1" });
        if (/contents\//.test(u.pathname) && m === "GET") return j(404, {});
        if (/contents\//.test(u.pathname) && m === "PUT") return j(201, { commit: { sha: "c1" }, content: { html_url: "https://github.com/o/r/blob/x/f" } });
        if (u.pathname.endsWith("/pulls")) return j(201, { number: 7, html_url: "https://github.com/o/r/pull/7", title: "t" });
        if (/check-runs$/.test(u.pathname)) return j(200, { check_runs: [{ name: "test", status: "completed", conclusion: "failure", html_url: "https://x", output: { title: "Błąd", summary: "1 test nie przeszedł" } }] });
        return j(404, {});
      }
      return r.abort();
    });
    const p = await c.newPage(); await p.goto(base);
    await p.fill("textarea", "Zrób zmiany"); await p.keyboard.press("Enter");
    await p.locator(".k-task").waitFor({ timeout: 10000 });
    assert.equal(await p.locator(".k-task").count(), 1, "jedna karta");
    await p.click(".k-task .k-btn.is-primary");
    await p.waitForSelector(".k-task.is-done", { timeout: 8000 });
    assert.ok(log.some((l) => /POST .*\/pulls$/.test(l)), "PR utworzony");
    assert.equal(log.filter((l) => /^PUT .*contents/.test(l)).length, 2, "dwa commity");
    await p.getByRole("button", { name: "Sprawdź CI" }).click();
    await p.getByText("CI nie przechodzi").waitFor({ timeout: 5000 });
    assert.equal(await p.getByRole("button", { name: "Popraw błędy CI" }).count(), 1);
    await c.close();
  },
  // Automatyczne streszczanie: przy bliskim limicie okna starsze wiadomości zastępuje streszczenie.
  async compaction(b, base) {
    const c = await newContext(b); const bodies = [];
    await c.route("**/*", (r) => {
      const u = new URL(r.request().url());
      if (u.hostname === "localhost") return r.continue();
      if (u.host !== "api.openai.com") return r.abort();
      if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: CORS });
      const body = r.request().postData() || ""; bodies.push(body);
      r.fulfill({ status: 200, headers: { ...CORS, "content-type": "text/event-stream" }, body: sse(/Streść tę rozmowę/.test(body) ? "Streszczenie: duży tekst o X" : "Odpowiedź") });
    });
    const p = await c.newPage(); await p.goto(base);
    const big = "Zażółć gęślą jaźń. ".repeat(21000);
    for (const t of [big, "ok", "trzecie pytanie"]) {
      await p.evaluate((v) => { const el = document.querySelector("textarea"); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set; set.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); }, t);
      await p.focus("textarea");
      await p.keyboard.press("Enter");
      await p.waitForFunction((k) => document.querySelectorAll(".k-prose").length >= k && !document.querySelector(".k-prose.is-streaming"), [big, "ok", "trzecie pytanie"].indexOf(t) + 1, { timeout: 40000 });
      await p.waitForTimeout(600);
    }
    const last = bodies.filter((x) => !/Streść tę rozmowę/.test(x)).pop();
    assert.ok(bodies.some((x) => /Streść tę rozmowę/.test(x)), "wykonano streszczenie");
    assert.ok(/STRESZCZENIE WCZEŚNIEJSZEJ/.test(last), "streszczenie w ostatnim żądaniu");
    assert.ok(!last.includes("Zażółć gęślą"), "duży tekst nie jest wysyłany ponownie");
    await c.close();
  },
  // Własne komendy: zapis /szablon, rozwinięcie /nazwa z argumentem, usunięcie.
  async templates(b, base) {
    const c = await newContext(b);
    await c.route("**/*", (r) => (new URL(r.request().url()).hostname === "localhost" ? r.continue() : r.abort()));
    const p = await c.newPage(); await p.goto(base);
    await p.fill("textarea", "/szablon tłumacz Przetłumacz na angielski: {{tekst}}"); await p.keyboard.press("Enter");
    await p.waitForTimeout(300);
    assert.equal(await p.inputValue("textarea"), "", "pole wyczyszczone po zapisie");
    await p.fill("textarea", "/tłum"); await p.waitForTimeout(200);
    assert.equal(await p.locator(".k-slash-item").count(), 1, "komenda w menu");
    await p.keyboard.press("Enter"); await p.waitForTimeout(200);
    assert.match(await p.inputValue("textarea"), /^Przetłumacz na angielski:/);
    await p.fill("textarea", "/tłumacz dzień dobry"); await p.keyboard.press("Enter"); await p.waitForTimeout(200);
    assert.equal(await p.inputValue("textarea"), "Przetłumacz na angielski: dzień dobry");
    await p.fill("textarea", "/usuńszablon tłumacz"); await p.keyboard.press("Enter"); await p.waitForTimeout(200);
    await p.fill("textarea", "/tłum"); await p.waitForTimeout(200);
    assert.equal(await p.locator(".k-slash-item").count(), 0, "komenda usunięta");
    await c.close();
  },
  // Ochrona hasłem: włączenie w ustawieniach, ekran blokady po odświeżeniu, złe i dobre hasło.
  async lock(b, base) {
    const c = await newContext(b);
    await c.route("**/*", (r) => (new URL(r.request().url()).hostname === "localhost" ? r.continue() : r.abort()));
    const p = await c.newPage(); await p.goto(base);
    await p.click(".k-account"); await p.waitForTimeout(300);
    await p.fill("input[aria-label='Nowe hasło']", "tajne-haslo-1"); await p.getByRole("button", { name: "Włącz" }).click();
    await p.getByText("Włączono").waitFor({ timeout: 8000 });
    assert.equal(await p.evaluate(() => localStorage.getItem("kaskada_dk_v1")), null, "jawny klucz usunięty");
    await p.reload(); await p.waitForTimeout(500);
    assert.equal(await p.locator(".k-lock").count(), 1, "ekran blokady");
    assert.equal(await p.locator(".k-shell").count(), 0, "aplikacja niezaładowana");
    await p.fill("input[aria-label='Hasło']", "zle-haslo-xyz"); await p.keyboard.press("Enter");
    await p.getByText("Nieprawidłowe hasło").waitFor({ timeout: 8000 });
    await p.fill("input[aria-label='Hasło']", "tajne-haslo-1"); await p.keyboard.press("Enter");
    await p.locator(".k-shell").waitFor({ timeout: 8000 });
    await c.close();
  },
  // Testy wizualne: brak poziomego przewijania i kontrast tekstu (WCAG AA) w obu motywach i na dwóch rozmiarach; zrzuty do e2e/shots.
  async visual(b, base) {
    const fs = require("node:fs"), path = require("node:path");
    const shots = path.join(__dirname, "shots"); fs.mkdirSync(shots, { recursive: true });
    const luminance = ([r, g, b2]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b2); };
    for (const theme of ["dark", "light"]) for (const [w, h, name] of [[1280, 800, "desktop"], [390, 844, "mobile"]]) {
      const c = await newContext(b, { viewport: { width: w, height: h } }, { cascade_theme_v1: theme });
      await c.route("**/*", (r) => (new URL(r.request().url()).hostname === "localhost" ? r.continue() : r.abort()));
      const p = await c.newPage(); await p.goto(base); await p.waitForTimeout(700);
      await p.screenshot({ path: path.join(shots, `${name}-${theme}.png`) });
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `${name}/${theme}: poziome przewijanie (+${overflow}px)`);
      const bad = await p.evaluate((sels) => {
        const parse = (s) => { const m = s.match(/[\d.]+/g).map(Number); return { rgb: m.slice(0, 3), a: m.length > 3 ? m[3] : 1 }; };
        const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
        const bg = (el) => { let cur = el; while (cur) { const c = parse(getComputedStyle(cur).backgroundColor); if (c.a > 0.9) return c.rgb; cur = cur.parentElement; } return [255, 255, 255]; };
        const out = [];
        for (const sel of sels) {
          const el = document.querySelector(sel); if (!el || !el.offsetParent) { out.push(sel + " (brak elementu)"); continue; }
          const fg = parse(getComputedStyle(el).color); const L1 = lum(fg.rgb), L2 = lum(bg(el));
          const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
          if (ratio < 4.5) out.push(sel + " " + ratio.toFixed(2));
        }
        return out;
      }, [".k-empty", "h1", ".k-chip-name", ".k-new", "input[aria-label=\"Szukaj w rozmowach\"]", ".k-starter", ".k-sub", "textarea.k-input"]);
      assert.deepEqual(bad, [], `${name}/${theme}: za niski kontrast ${JSON.stringify(bad)}`);
      await c.close();
    }
  },
  // /obraz: generowanie obrazu (mock OpenAI) -> miniatura w odpowiedzi.
  async image(b, base) {
    const c = await newContext(b); let req = null;
    const png = "iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAIAAABvFaqvAAAAH0lEQVR4nGO4o6FBFcQwatCoQaMGjRo0atCoQQNvEADnQaMfLH9TNwAAAABJRU5ErkJggg==";
    await c.route("**/*", (r) => {
      const u = new URL(r.request().url());
      if (u.hostname === "localhost") return r.continue();
      if (u.host !== "api.openai.com") return r.abort();
      if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: CORS });
      req = JSON.parse(r.request().postData() || "{}");
      r.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify({ data: [{ b64_json: png }] }) });
    });
    const p = await c.newPage(); await p.goto(base);
    await p.fill("textarea", "/obraz czerwony kwadrat"); await p.keyboard.press("Enter");
    await p.locator(".k-gen-img img").waitFor({ timeout: 15000 });
    assert.equal(req.prompt, "czerwony kwadrat");
    assert.match(await p.locator(".k-gen-img img").getAttribute("src"), /^data:image\//);
    await c.close();
  },
  // Wysuwane menu zawsze mieszczą się w oknie (lub się przewijają).
  async menus(b, base) {
    for (const [w, h] of [[1280, 800], [1280, 380], [360, 460], [360, 740], [800, 300], [320, 568]]) {
      const c = await newContext(b, { viewport: { width: w, height: h } });
      await c.route("**/*", (r) => (new URL(r.request().url()).hostname === "localhost" ? r.continue() : r.abort()));
      const p = await c.newPage(); await p.goto(base); await p.waitForTimeout(400);
      for (const sel of [".k-chip", ".k-plus button"]) {
        await p.click(sel); await p.waitForTimeout(150);
        const rs = await p.evaluate(() => [...document.querySelectorAll(".k-menu")].map((e) => { const r = e.getBoundingClientRect(); return { t: r.top, l: r.left, b: r.bottom, r: r.right }; }));
        assert.ok(rs.length > 0, `menu otwarte (${sel})`);
        for (const r of rs) assert.ok(r.t >= 7 && r.l >= 7 && r.b <= h - 7 && r.r <= w - 7, `${w}x${h} ${sel} poza ekranem ${JSON.stringify(r)}`);
        await p.keyboard.press("Escape"); await p.mouse.click(2, 2);
      }
      await c.close();
    }
  },
};

(async () => {
  const srv = serve(); const base = `http://localhost:${srv.address().port}/`;
  const b = await chromium.launch(); let failed = 0;
  const only = process.argv[2];
  for (const [name, fn] of Object.entries(scenarios)) {
    if (only && only !== name) continue;
    try { await fn(b, base); console.log("ok  ", name); }
    catch (e) { failed++; console.log("FAIL", name, "-", e.message.split("\n")[0]); }
  }
  await b.close(); srv.close();
  process.exit(failed ? 1 : 0);
})();
