import assert from "node:assert/strict";
import { test } from "node:test";

class MemStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? (this.m.get(k) as string) : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  clear() { this.m.clear(); }
}
const mem = new MemStorage();
Object.defineProperty(globalThis, "localStorage", { value: mem, configurable: true });

const { sealLocal, openLocal, setSessionMasterKey, DEVICE_KEY_STORAGE_NAME } = await import("../src/utils/crypto");
const { enablePassword, unlockWithPassword, disablePassword, isPasswordProtected, validatePassphrase } = await import("../src/utils/lock");
const { maskSecrets, formatErrorReport } = await import("../src/utils/errorLog");

test("ochrona hasłem: jawny klucz znika, złe hasło nie odblokowuje, dobre odczytuje dane", async () => {
  const sealed = sealLocal("sekretny-klucz", "scope", mem as unknown as Storage);
  assert.equal(openLocal(sealed, "scope", mem as unknown as Storage), "sekretny-klucz");
  assert.ok(mem.getItem(DEVICE_KEY_STORAGE_NAME));

  await enablePassword("dobre-haslo-123", mem as unknown as Storage);
  assert.equal(mem.getItem(DEVICE_KEY_STORAGE_NAME), null, "jawny klucz usunięty");
  assert.equal(isPasswordProtected(mem as unknown as Storage), true);

  // symulacja odświeżenia karty: klucz sesji wyczyszczony
  setSessionMasterKey(null);
  assert.equal(openLocal(sealed, "scope", mem as unknown as Storage), "", "zablokowane bez hasła");
  assert.equal(await unlockWithPassword("zle-haslo-123", mem as unknown as Storage), false);
  assert.equal(await unlockWithPassword("dobre-haslo-123", mem as unknown as Storage), true);
  assert.equal(openLocal(sealed, "scope", mem as unknown as Storage), "sekretny-klucz");

  disablePassword(mem as unknown as Storage);
  assert.ok(mem.getItem(DEVICE_KEY_STORAGE_NAME));
  assert.equal(isPasswordProtected(mem as unknown as Storage), false);
  setSessionMasterKey(null);
  assert.equal(openLocal(sealed, "scope", mem as unknown as Storage), "sekretny-klucz");
});

test("validatePassphrase wymaga 8 znaków", () => {
  assert.ok(validatePassphrase("krótkie"));
  assert.equal(validatePassphrase("wystarczająco"), null);
});

test("dziennik błędów maskuje klucze i parametry adresów", () => {
  const t = maskSecrets("fetch https://api.x.com/v1?key=AIzaSyDabcdefghijklmnop Bearer abcdefghijklmnop sk-abcdef1234567890 ghp_abcd1234efgh5678");
  assert.ok(!t.includes("abcdefghijklmnop"));
  assert.ok(!t.includes("1234567890"));
  assert.ok(!t.includes("key=AIza"));
  assert.match(formatErrorReport([]), /brak błędów/);
});
