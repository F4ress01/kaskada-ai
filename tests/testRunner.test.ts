import assert from "node:assert/strict";
import { test } from "node:test";
import { isTestCode, transpileRunnableCode } from "../src/services/testRunner";

test("isTestCode wykrywa testy JS/TS/JSX/TSX i ignoruje zwykły HTML/JSON", () => {
  assert.equal(
    isTestCode("ts", `import { test, expect } from "vitest"; test("sum", () => expect(1+1).toBe(2));`),
    true
  );
  assert.equal(
    isTestCode("js", `describe("math", () => { it("works", () => assert.equal(2 * 2, 4)); });`),
    true
  );
  assert.equal(
    isTestCode("tsx", `test("renders", () => { expect("<div></div>").toContain("div"); });`),
    true
  );
  assert.equal(isTestCode("ts", `export const sum = (a: number, b: number) => a + b;`), false);
  assert.equal(isTestCode("html", `<script>test("a", () => {})</script>`), false);
  assert.equal(isTestCode("json", `{"test": "expect(1)"}`), false);
});

test("transpileRunnableCode kompiluje TypeScript, JSX oraz importy ESM", async () => {
  const tsRes = await transpileRunnableCode(
    "ts",
    `
    import { expect, test } from "vitest";
    interface User { id: number; name: string; }
    const user: User = { id: 1, name: "Ala" };
    test("user", () => expect(user.name).toBe("Ala"));
    `
  );
  assert.equal(tsRes.error, undefined);
  assert.ok(!tsRes.js.includes("interface User"));
  assert.match(tsRes.js, /require\(["']vitest["']\)/);

  const jsxRes = await transpileRunnableCode("tsx", `const el = <div className="x">Hello</div>;`);
  assert.equal(jsxRes.error, undefined);
  assert.match(jsxRes.js, /React\.createElement/);

  const badRes = await transpileRunnableCode("ts", `const x: = ;`);
  assert.ok(badRes.error && badRes.error.length > 0);
});
