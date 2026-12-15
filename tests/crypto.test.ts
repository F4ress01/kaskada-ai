import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEVICE_KEY_STORAGE_NAME,
  decryptCloudString,
  encryptCloudString,
  hashOwnerId,
  isCloudEncrypted,
  isHashedOwnerId,
  isLocalSealed,
  migrateLocalStorageEncryption,
  openLocal,
  sealLocal,
  sha256Hex,
} from "../src/utils/crypto";
import { createBackup, restoreBackup } from "../src/utils/backup";
import {
  claimLocalData,
  loadKeys,
  loadProfileName,
  loadThreads,
  saveKeys,
  saveProfileName,
  saveThreads,
} from "../src/utils/storage";
import { getStoredGitHubToken, setStoredGitHubToken } from "../src/services/githubService";

function createFakeStorage(init: Record<string, string> = {}): Storage {
  const map = new Map<string, string>(Object.entries(init));
  return new Proxy(
    {
      get length() {
        return map.size;
      },
      clear: () => map.clear(),
      getItem: (k: string) => map.get(k) ?? null,
      key: (i: number) => [...map.keys()][i] ?? null,
      removeItem: (k: string) => void map.delete(k),
      setItem: (k: string, v: string) => void map.set(k, v),
    },
    {
      ownKeys: () => [...map.keys()],
      getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
    }
  ) as unknown as Storage;
}

if (typeof globalThis.localStorage === "undefined") {
  Object.defineProperty(globalThis, "localStorage", {
    value: createFakeStorage(),
    configurable: true,
  });
}

test("sha256Hex jest zgodny z wektorami testowymi NIST FIPS 180-4", () => {
  assert.equal(
    sha256Hex(""),
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
  );
  assert.equal(
    sha256Hex("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
  );
});

test("sealLocal i openLocal szyfrują z losowym nonce, chronią integralność i obsługują UTF-8", () => {
  const st = createFakeStorage();
  const secret = "sk-proj-żółć-🚀-" + "A".repeat(48_000);
  const c1 = sealLocal(secret, "scope_a", st);
  const c2 = sealLocal(secret, "scope_a", st);

  assert.ok(isLocalSealed(c1));
  assert.ok(isLocalSealed(c2));
  assert.notEqual(c1, c2);
  assert.doesNotMatch(c1, /sk-proj/);

  assert.equal(openLocal(c1, "scope_a", st), secret);
  assert.equal(openLocal(c2, "scope_a", st), secret);

  // Błędny scope lub naruszony szyfrogram nie może zwrócić tajnych danych
  assert.equal(openLocal(c1, "scope_b", st), "");
  const parts = c1.split(":");
  const tampered = `${parts[0]}:${parts[1]}:${parts[2].slice(0, -4)}XXXX:${parts[3]}`;
  assert.equal(openLocal(tampered, "scope_a", st), "");

  // Starszy czysty tekst przechodzi bez zmian (kompatybilność wsteczna)
  assert.equal(openLocal("legacy-plaintext", "scope_a", st), "legacy-plaintext");
});

test("hashOwnerId hashuje UID i współpracuje z claimLocalData", () => {
  const h1 = hashOwnerId("uid_alpha_123");
  const h2 = hashOwnerId("uid_alpha_123");
  const h3 = hashOwnerId("uid_beta_456");

  assert.ok(isHashedOwnerId(h1));
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.doesNotMatch(h1, /uid_alpha_123/);

  localStorage.clear();
  localStorage.setItem("cascade_data_owner_v1", "uid_alpha_123"); // starszy surowy UID
  assert.equal(claimLocalData("uid_alpha_123"), false);
  assert.equal(localStorage.getItem("cascade_data_owner_v1"), h1);
  assert.equal(claimLocalData("uid_beta_456"), true);
  assert.equal(localStorage.getItem("cascade_data_owner_v1"), h3);
});

test("klucze API, wiadomości, token GitHub i profil są szyfrowane w localStorage", () => {
  localStorage.clear();

  saveKeys({
    openai: "sk-test-openai-123456",
    anthropic: "sk-ant-789",
    gemini: "",
    groq: "",
    openrouter: "",
    nvidia: "",
    mistral: "",
    ollamaEnabled: true,
  });
  const rawKeys = localStorage.getItem("cascade_ts_api_keys_v2")!;
  assert.ok(isLocalSealed(rawKeys));
  assert.doesNotMatch(rawKeys, /sk-test-openai/);
  assert.equal(loadKeys().openai, "sk-test-openai-123456");
  assert.equal(loadKeys().ollamaEnabled, true);

  setStoredGitHubToken("ghp_secretTokenValue999");
  const rawGh = localStorage.getItem("kaskada_github_token")!;
  assert.ok(isLocalSealed(rawGh));
  assert.doesNotMatch(rawGh, /ghp_secretTokenValue999/);
  assert.equal(getStoredGitHubToken(), "ghp_secretTokenValue999");

  saveProfileName("Jan Kowalski");
  const rawName = localStorage.getItem("cascade_profile_name_v1")!;
  assert.ok(isLocalSealed(rawName));
  assert.doesNotMatch(rawName, /Jan Kowalski/);
  assert.equal(loadProfileName(), "Jan Kowalski");

  saveThreads([
    {
      id: "t-1",
      title: "Poufna rozmowa",
      groupId: "",
      updatedAt: 1000,
      messagesLoaded: true,
      messages: [
        {
          id: "m-1",
          kind: "user",
          content: "Hasło testowe ąćęłńóśźż",
        },
      ],
    },
  ]);
  const rawThreads = localStorage.getItem("cascade_ts_threads_v1")!;
  assert.ok(isLocalSealed(rawThreads));
  assert.doesNotMatch(rawThreads, /Poufna rozmowa/);
  assert.doesNotMatch(rawThreads, /Hasło testowe/);
  const loaded = loadThreads();
  assert.equal(loaded[0].title, "Poufna rozmowa");
  assert.equal(loaded[0].messages[0].content, "Hasło testowe ąćęłńóśźż");
});

test("migrateLocalStorageEncryption szyfruje istniejące dane oraz backup przenosi je bezpiecznie", () => {
  const st = createFakeStorage({
    cascade_data_owner_v1: "user_99",
    cascade_ts_api_keys_v2: JSON.stringify({ openai: "sk-legacy" }),
    cascade_ts_threads_v1: JSON.stringify([{ id: "1", title: "Stary czat", messages: [] }]),
    kaskada_github_token: "ghp_legacy",
    cascade_theme_v1: "dark",
  });

  migrateLocalStorageEncryption(st);
  assert.ok(isHashedOwnerId(st.getItem("cascade_data_owner_v1") || ""));
  assert.ok(isLocalSealed(st.getItem("cascade_ts_api_keys_v2") || ""));
  assert.ok(isLocalSealed(st.getItem("cascade_ts_threads_v1") || ""));
  assert.ok(isLocalSealed(st.getItem("kaskada_github_token") || ""));
  assert.equal(st.getItem("cascade_theme_v1"), "dark");

  const exported = createBackup(st, true);
  assert.equal(exported.data[DEVICE_KEY_STORAGE_NAME], undefined);
  assert.equal(JSON.parse(exported.data.cascade_ts_api_keys_v2).openai, "sk-legacy");

  const target = createFakeStorage();
  restoreBackup(target, exported);
  const restoredKeys = target.getItem("cascade_ts_api_keys_v2") || "";
  assert.ok(isLocalSealed(restoredKeys));
  assert.equal(
    JSON.parse(openLocal(restoredKeys, "cascade_ts_api_keys_v2", target)).openai,
    "sk-legacy"
  );
});

test("encryptCloudString i decryptCloudString szyfrują AES-256-GCM z izolacją UID i kontekstu", async () => {
  const uid = "firebase_uid_001";
  const otherUid = "firebase_uid_002";
  const secretMsg = "Prywatna wiadomość ąćęłńóśźż 🔐 " + "x".repeat(4096);

  const c1 = await encryptCloudString(uid, secretMsg, "msg:content");
  const c2 = await encryptCloudString(uid, secretMsg, "msg:content");

  assert.ok(isCloudEncrypted(c1));
  assert.ok(isCloudEncrypted(c2));
  assert.notEqual(c1, c2);
  assert.doesNotMatch(c1, /Prywatna wiadomość/);

  assert.equal(await decryptCloudString(uid, c1, "msg:content"), secretMsg);
  assert.equal(await decryptCloudString(otherUid, c1, "msg:content"), "");
  assert.equal(await decryptCloudString(uid, c1, "secret:openai"), "");
  assert.equal(await decryptCloudString(uid, "niezaszyfrowany-tekst", "msg:content"), "niezaszyfrowany-tekst");
  assert.equal(await encryptCloudString(uid, "", "msg:content"), "");
});
