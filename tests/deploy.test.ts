import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApiUrl, normalizeApiBaseUrl, shouldProbeBackend } from "../src/services/apiBase";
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

test("CORS domyślnie akceptuje localhost i APP_URL (bez dzikiej karty *.github.io)", () => {
  const emptyList = parseAllowedOrigins("");
  assert.equal(isOriginAllowed("https://f4ress01.github.io", emptyList), false);
  assert.equal(isOriginAllowed("https://inny.github.io", emptyList), false);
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

test("shouldProbeBackend pomija zapytanie o /api/health na hostingu statycznym", () => {
  assert.equal(shouldProbeBackend("f4ress01.github.io"), false);
  assert.equal(shouldProbeBackend("app.pages.dev"), false);
  assert.equal(shouldProbeBackend("localhost"), true);
  assert.equal(shouldProbeBackend("kaskada.example.com"), true);
});
