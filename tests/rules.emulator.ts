/** Uruchamiane przez `bun run test:rules` (wymaga Javy i emulatora Firestore). */
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, test } from "node:test";
import { DIRTY_DOZEN_CASES } from "../firestore.rules.test";

let env: RulesTestEnvironment;

const stamps = () => ({ createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
const PROFILE = {
  ownerId: "user_1", email: "a@example.com", displayName: "Jan", theme: "dark",
  switchMode: "manual", selectedModelId: "m", systemPrompt: "",
};
const KEYS = {
  ownerId: "user_1", openai: "", anthropic: "", gemini: "", groq: "",
  openrouter: "", nvidia: "", mistral: "", ollamaEnabled: false,
};
const THREAD = { ownerId: "user_1", title: "T", groupId: "", clientUpdatedAt: 1 };
const MESSAGE = { ownerId: "user_1", threadId: "thread_1", orderIndex: 0, kind: "user", content: "hej" };
const FILE = { id: "a", name: "f.txt", mimeType: "text/plain", kind: "text", size: 1 };

const owner = () => env.authenticatedContext("user_1", { email_verified: true }).firestore();

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-kaskada",
    firestore: { rules: readFileSync("firestore.rules", "utf8") },
  });
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "users/user_1"), { ...PROFILE, ...stamps() });
    await setDoc(doc(db, "users/user_1/secrets/apiKeys"), { ...KEYS, ...stamps() });
    await setDoc(doc(db, "users/user_1/groups/group_1"), { ownerId: "user_1", name: "Praca", ...stamps() });
    await setDoc(doc(db, "users/user_1/threads/thread_1"), { ...THREAD, ...stamps() });
  });
});

after(async () => {
  await env?.cleanup();
});

test("właściciel może wykonać zwykłe zapisy aplikacji", async () => {
  const db = owner();
  const message = doc(db, "users/user_1/threads/thread_1/messages/ok");
  await assertSucceeds(updateDoc(doc(db, "users/user_1"), { theme: "light", updatedAt: serverTimestamp() }));
  await assertSucceeds(setDoc(doc(db, "users/user_1/threads/thread_2"), { ...THREAD, ...stamps() }));
  await assertSucceeds(setDoc(message, { ...MESSAGE, attachments: [FILE], ...stamps() }));
  await assertSucceeds(updateDoc(message, { content: "nowa", updatedAt: serverTimestamp() }));
  await assertSucceeds(
    getDocs(
      query(
        collection(db, "users/user_1/threads/thread_1/messages"),
        where("ownerId", "==", "user_1"),
        orderBy(documentId()),
        limit(500)
      )
    )
  );
});

const SHARE_ID = "abcdefghijklmnopqrstuvwx";
const SHARED = { ownerId: "user_1", title: "Rozmowa", payload: '{"v":1,"messages":[]}' };

test("shared: weryfikowany właściciel tworzy, każdy czyta po id, nikt nie listuje ani nie edytuje", async () => {
  const owner = env.authenticatedContext("user_1", { email_verified: true }).firestore();
  await assertSucceeds(setDoc(doc(owner, "shared", SHARE_ID), { ...SHARED, createdAt: serverTimestamp() }));
  const anon = env.unauthenticatedContext().firestore();
  await assertSucceeds(getDoc(doc(anon, "shared", SHARE_ID)));
  await assertFails(getDocs(collection(anon, "shared")));
  await assertFails(updateDoc(doc(owner, "shared", SHARE_ID), { title: "Inna" }));
  await assertFails(getDoc(doc(anon, "shared", "krotkie")));
});

test("shared: obcy ani niezweryfikowany użytkownik nie tworzy ani nie usuwa cudzych", async () => {
  const unverified = env.authenticatedContext("user_1", { email_verified: false }).firestore();
  await assertFails(setDoc(doc(unverified, "shared", SHARE_ID), { ...SHARED, createdAt: serverTimestamp() }));
  const other = env.authenticatedContext("user_2", { email_verified: true }).firestore();
  await assertFails(setDoc(doc(other, "shared", SHARE_ID), { ...SHARED, createdAt: serverTimestamp() }));
  const owner = env.authenticatedContext("user_1", { email_verified: true }).firestore();
  await assertSucceeds(setDoc(doc(owner, "shared", SHARE_ID), { ...SHARED, createdAt: serverTimestamp() }));
  await assertFails(deleteDoc(doc(other, "shared", SHARE_ID)));
  await assertFails(setDoc(doc(owner, "shared", "abcdefghijklmnopqrstuvwy"), { ...SHARED, extra: 1, createdAt: serverTimestamp() }));
  await assertSucceeds(deleteDoc(doc(owner, "shared", SHARE_ID)));
});

for (const c of DIRTY_DOZEN_CASES) {
  test(`#${c.id} ${c.name}`, async () => {
    // Profil istnieje, a przypadek 1 sprawdza "create".
    if (c.id === 1) await env.clearFirestore();
    const db = env.authenticatedContext(c.actorUid, { email_verified: c.emailVerified }).firestore();
    const ref = doc(db, c.path.slice(1));
    let payload: Record<string, unknown> = { ...c.payload };
    // Przypadek 11: poprawne elementy, żeby odrzucenie wynikało wyłącznie z liczby.
    if (c.id === 11) payload.attachments = Array.from({ length: 7 }, () => FILE);
    if (c.operation === "get" || c.operation === "list") return void (await assertFails(getDoc(ref)));
    if (c.operation === "update") {
      return void (await assertFails(updateDoc(ref, { ...payload, updatedAt: serverTimestamp() })));
    }
    if (c.id !== 7) payload = { ...payload, ...stamps() };
    await assertFails(setDoc(ref, payload));
  });
}
