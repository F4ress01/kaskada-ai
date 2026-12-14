import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApiUrl, isStaticPagesHostWithoutApi, normalizeApiBaseUrl } from "../src/services/apiBase";
import { isOriginAllowed, parseAllowedOrigins } from "../src/services/cors";

test("normalizeApiBaseUrl i buildApiUrl poprawnie łączą adresy API", () => {
  assert.equal(normalizeApiBaseUrl("https://api.example.com///"), "https://api.example.com");
  assert.equal(normalizeApiBaseUrl("invalid-host"), "");
  assert.equal(buildApiUrl("/api/chat/stream", ""), "/api/chat/stream");
  assert.equal(
    buildApiUrl("api/chat/stream", "https://api.example.com/"),
    "https://api.example.com/api/chat/stream"
  );
});

test("isStaticPagesHostWithoutApi wykrywa GitHub Pages bez skonfigurowanego API", () => {
  assert.equal(isStaticPagesHostWithoutApi("f4ress01.github.io", ""), false);
  assert.equal(isStaticPagesHostWithoutApi("f4ress01.github.io", "https://api.example.com"), false);
  assert.equal(isStaticPagesHostWithoutApi("localhost", ""), false);
});

test("CORS domyślnie akceptuje GitHub Pages, localhost i APP_URL", () => {
  const emptyList = parseAllowedOrigins("");
  assert.equal(isOriginAllowed("https://f4ress01.github.io", emptyList), true);
  assert.equal(isOriginAllowed("http://localhost:3000", emptyList), true);
  assert.equal(
    isOriginAllowed("https://custom-host.run.app", emptyList, "https://custom-host.run.app/app"),
    true
  );
  assert.equal(isOriginAllowed("https://evil.example.com", emptyList), false);
});

test("CORS obsługuje jawne listy domen i znak *", () => {
  const explicit = parseAllowedOrigins("https://f4ress01.github.io/nowa-nazwa/, https://app.example.com");
  assert.deepEqual(explicit, ["https://f4ress01.github.io", "https://app.example.com"]);
  assert.equal(isOriginAllowed("https://f4ress01.github.io", explicit), true);
  assert.equal(isOriginAllowed("https://other.github.io", explicit), false);
  assert.equal(isOriginAllowed("https://any.example.org", parseAllowedOrigins("*")), true);
});
