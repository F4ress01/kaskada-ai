import type { User } from "firebase/auth";
import {
  collection,
  documentId,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  type WriteBatch,
} from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "../firebase";
import type {
  ApiKeys,
  ChatMessage,
  ChatThread,
  ComparisonEntry,
  MessageMeta,
  SwitchMode,
  SystemPromptPreset,
  ThreadGroup,
} from "../types";
import { clampAttachmentText, emptyApiKeys, hasAnyConfiguredProvider } from "../utils/storage";
import { decryptCloudString, encryptCloudString, isCloudEncrypted } from "../utils/crypto";

const PAGE_SIZE = 500;
const BATCH_SIZE = 200;
const CLOUD_TEXT_LIMIT = 16000;

/** Pobiera wszystkie dokumenty właściciela stronami (bez gubienia po limicie). */
async function fetchAllOwned(uid: string, ...path: string[]) {
  const [first, ...rest] = path;
  const ref = collection(db, first, ...rest);
  const docs: QueryDocumentSnapshot<DocumentData>[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
  do {
    const snap: QuerySnapshot<DocumentData> = await getDocs(
      query(
        ref,
        where("ownerId", "==", uid),
        orderBy(documentId()),
        ...(cursor ? [startAfter(cursor)] : []),
        limit(PAGE_SIZE)
      )
    );
    docs.push(...snap.docs);
    cursor = snap.docs.length === PAGE_SIZE ? snap.docs[snap.docs.length - 1] : null;
  } while (cursor);
  return docs;
}

async function commitInChunks(ops: Array<(batch: WriteBatch) => void>): Promise<void> {
  for (let i = 0; i < ops.length; i += BATCH_SIZE) {
    const batch = writeBatch(db);
    ops.slice(i, i + BATCH_SIZE).forEach((op) => op(batch));
    await batch.commit();
  }
}

export function sanitizeFirestoreId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_\-]/g, "-").slice(0, 128);
  return cleaned || `id-${Date.now()}`;
}

function clampString(val: unknown, maxLen: number): string {
  const s = typeof val === "string" ? val : "";
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function buildStrictMeta(meta: MessageMeta | undefined): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const result: Record<string, unknown> = {
    modelName: clampString(meta.modelName || "Model AI", 160),
    provider: clampString(meta.provider || "openai", 40),
    ms: typeof meta.ms === "number" && meta.ms >= 0 ? Math.round(meta.ms) : 0,
  };
  if (typeof meta.tokens === "number" && Number.isFinite(meta.tokens)) {
    result.tokens = meta.tokens;
  } else if (meta.tokens === null) {
    result.tokens = null;
  }
  if (typeof meta.inputTokens === "number" && Number.isFinite(meta.inputTokens)) {
    result.inputTokens = meta.inputTokens;
  } else if (meta.inputTokens === null) {
    result.inputTokens = null;
  }
  if (typeof meta.outputTokens === "number" && Number.isFinite(meta.outputTokens)) {
    result.outputTokens = meta.outputTokens;
  } else if (meta.outputTokens === null) {
    result.outputTokens = null;
  }
  return result;
}

async function buildStrictAttachments(
  uid: string,
  msg: ChatMessage
): Promise<Array<Record<string, unknown>> | undefined> {
  if (!msg.attachments || msg.attachments.length === 0) return undefined;
  return Promise.all(
    msg.attachments.slice(0, 6).map(async (att) => {
      const cleanName = clampString(att.name || "plik", 200);
      const clean: Record<string, unknown> = {
        id: sanitizeFirestoreId(att.id),
        name: await encryptCloudString(uid, cleanName, "msg:att:name"),
        mimeType: clampString(att.mimeType || "application/octet-stream", 120),
        kind: att.kind === "image" ? "image" : "text",
        size: typeof att.size === "number" && att.size >= 0 ? att.size : 0,
      };
      if (att.kind === "text" && typeof att.textContent === "string") {
        const clampedText = clampAttachmentText(att.textContent, CLOUD_TEXT_LIMIT);
        clean.textContent = await encryptCloudString(uid, clampedText, "msg:att:text");
      }
      return clean;
    })
  );
}

async function buildStrictComparisons(
  uid: string,
  comparisons: ComparisonEntry[] | undefined
): Promise<Array<Record<string, unknown>> | undefined> {
  if (!comparisons || comparisons.length === 0) return undefined;
  return Promise.all(
    comparisons.slice(0, 4).map(async (c) => {
      const cleanContent = clampString(c.content || "", 100000);
      const item: Record<string, unknown> = {
        id: sanitizeFirestoreId(c.id),
        modelId: clampString(c.modelId || "unknown", 160),
        modelName: clampString(c.modelName || "Model AI", 160),
        provider: clampString(c.provider || "openai", 40),
        content: await encryptCloudString(uid, cleanContent, "msg:cmp:content"),
      };
      if (typeof c.error === "string" && c.error.trim()) {
        item.error = await encryptCloudString(
          uid,
          clampString(c.error, 1000),
          "msg:cmp:error"
        );
      }
      const cleanMeta = buildStrictMeta(c.meta);
      if (cleanMeta) {
        item.meta = cleanMeta;
      }
      return item;
    })
  );
}

async function buildMessagePayload(
  uid: string,
  threadId: string,
  msg: ChatMessage,
  orderIndex: number,
  isCreate: boolean
): Promise<Record<string, unknown>> {
  const cleanContent = clampString(msg.content || "", 100000);
  const [encryptedContent, cleanAttachments, cleanComparisons] = await Promise.all([
    encryptCloudString(uid, cleanContent, "msg:content"),
    buildStrictAttachments(uid, msg),
    buildStrictComparisons(uid, msg.comparisons),
  ]);
  const payload: Record<string, unknown> = {
    ownerId: uid,
    threadId,
    orderIndex: Math.max(0, Math.min(100000, orderIndex)),
    kind: msg.kind,
    content: encryptedContent,
    updatedAt: serverTimestamp(),
  };
  if (isCreate) {
    payload.createdAt = serverTimestamp();
  }
  const cleanMeta = buildStrictMeta(msg.meta);
  if (cleanMeta) payload.meta = cleanMeta;
  if (cleanAttachments) payload.attachments = cleanAttachments;
  if (cleanComparisons) payload.comparisons = cleanComparisons;
  if (typeof msg.selectedCompareId === "string" && msg.selectedCompareId) {
    payload.selectedCompareId = sanitizeFirestoreId(msg.selectedCompareId);
  }
  return payload;
}

export interface LoadedCloudState {
  profile: {
    displayName: string;
    photoUrl: string;
    theme: "dark" | "light";
    switchMode: SwitchMode;
    selectedModelId: string | null;
    systemPrompt: string;
  } | null;
  keys: ApiKeys | null;
  groups: ThreadGroup[];
  presets: SystemPromptPreset[];
  threads: ChatThread[];
}

export async function ensureUserProfile(
  user: User,
  localDefaults: {
    displayName?: string;
    photoUrl?: string;
    theme: "dark" | "light";
    switchMode: SwitchMode;
    selectedModelId: string | null;
    systemPrompt: string;
  }
): Promise<LoadedCloudState["profile"]> {
  const uid = user.uid;
  const path = `users/${uid}`;
  const ref = doc(db, "users", uid);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const initialEmail = clampString(user.email || "", 200);
      const initialName = clampString(
        user.displayName || localDefaults.displayName || "Użytkownik",
        120
      );
      const initialPhoto = clampString(
        localDefaults.photoUrl || user.photoURL || "",
        24000
      );
      const initialPrompt = clampString(localDefaults.systemPrompt || "", 8000);
      const [encEmail, encName, encPhoto, encPrompt] = await Promise.all([
        encryptCloudString(uid, initialEmail, "profile:email"),
        encryptCloudString(uid, initialName, "profile:displayName"),
        initialPhoto ? encryptCloudString(uid, initialPhoto, "profile:photoUrl") : Promise.resolve(""),
        encryptCloudString(uid, initialPrompt, "profile:systemPrompt"),
      ]);
      await setDoc(ref, {
        ownerId: uid,
        email: encEmail,
        displayName: encName,
        ...(encPhoto ? { photoUrl: encPhoto } : {}),
        theme: localDefaults.theme,
        switchMode: localDefaults.switchMode,
        selectedModelId: clampString(localDefaults.selectedModelId || "", 160),
        systemPrompt: encPrompt,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return {
        displayName: initialName,
        photoUrl: initialPhoto,
        theme: localDefaults.theme,
        switchMode: localDefaults.switchMode,
        selectedModelId: localDefaults.selectedModelId,
        systemPrompt: localDefaults.systemPrompt,
      };
    }

    const data = snap.data();
    const [decEmail, decName, decPhoto, decPrompt] = await Promise.all([
      decryptCloudString(uid, data.email, "profile:email"),
      decryptCloudString(uid, data.displayName, "profile:displayName"),
      decryptCloudString(uid, data.photoUrl, "profile:photoUrl"),
      decryptCloudString(uid, data.systemPrompt, "profile:systemPrompt"),
    ]);

    const nextEmail = clampString(user.email || "", 200);
    const storedName = decName.trim();
    const nextName = clampString(storedName || user.displayName || "Użytkownik", 120);
    const storedPhoto = decPhoto;
    const fallbackPhoto = clampString(user.photoURL || "", 24000);
    const resolvedPhoto = storedPhoto || fallbackPhoto;

    const patch: Record<string, unknown> = {};
    if (decEmail !== nextEmail || (nextEmail && !isCloudEncrypted(data.email))) {
      patch.email = await encryptCloudString(uid, nextEmail, "profile:email");
    }
    if (!storedName || !isCloudEncrypted(data.displayName)) {
      patch.displayName = await encryptCloudString(uid, nextName, "profile:displayName");
    }
    if ((!storedPhoto && resolvedPhoto) || (resolvedPhoto && !isCloudEncrypted(data.photoUrl))) {
      patch.photoUrl = await encryptCloudString(uid, resolvedPhoto, "profile:photoUrl");
    }
    if (decPrompt && !isCloudEncrypted(data.systemPrompt)) {
      patch.systemPrompt = await encryptCloudString(
        uid,
        clampString(decPrompt, 8000),
        "profile:systemPrompt"
      );
    }

    if (Object.keys(patch).length > 0) {
      await updateDoc(ref, {
        ...patch,
        updatedAt: serverTimestamp(),
      });
    }

    return {
      displayName: nextName,
      photoUrl: resolvedPhoto,
      theme: data.theme === "light" ? "light" : "dark",
      switchMode: data.switchMode === "cascade" ? "cascade" : "manual",
      selectedModelId:
        typeof data.selectedModelId === "string" && data.selectedModelId
          ? data.selectedModelId
          : null,
      systemPrompt: decPrompt,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadUserCloudData(
  user: User,
  localDefaults: {
    displayName?: string;
    photoUrl?: string;
    theme: "dark" | "light";
    switchMode: SwitchMode;
    selectedModelId: string | null;
    systemPrompt: string;
    keys: ApiKeys;
  }
): Promise<LoadedCloudState> {
  const uid = user.uid;
  const profile = await ensureUserProfile(user, {
    displayName: localDefaults.displayName,
    photoUrl: localDefaults.photoUrl,
    theme: localDefaults.theme,
    switchMode: localDefaults.switchMode,
    selectedModelId: localDefaults.selectedModelId,
    systemPrompt: localDefaults.systemPrompt,
  });

  // 1. Load isolated API keys
  const keysPath = `users/${uid}/secrets/apiKeys`;
  let cloudKeys: ApiKeys | null = null;
  try {
    const keysSnap = await getDoc(doc(db, "users", uid, "secrets", "apiKeys"));
    if (keysSnap.exists()) {
      const d = keysSnap.data();
      const [openai, anthropic, gemini, groq, openrouter, nvidia, mistral] = await Promise.all([
        decryptCloudString(uid, d.openai, "secret:openai"),
        decryptCloudString(uid, d.anthropic, "secret:anthropic"),
        decryptCloudString(uid, d.gemini, "secret:gemini"),
        decryptCloudString(uid, d.groq, "secret:groq"),
        decryptCloudString(uid, d.openrouter, "secret:openrouter"),
        decryptCloudString(uid, d.nvidia, "secret:nvidia"),
        decryptCloudString(uid, d.mistral, "secret:mistral"),
      ]);
      cloudKeys = {
        openai,
        anthropic,
        gemini,
        groq,
        openrouter,
        nvidia,
        mistral,
        ollamaEnabled: Boolean(d.ollamaEnabled),
      };
    } else if (hasAnyConfiguredProvider(localDefaults.keys)) {
      // First sign-in migration: preserve keys user entered locally before logging in
      await saveCloudApiKeys(uid, localDefaults.keys);
      cloudKeys = localDefaults.keys;
    } else {
      cloudKeys = emptyApiKeys();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, keysPath);
  }

  // 2. Load thread groups
  const groupsPath = `users/${uid}/groups`;
  let groups: ThreadGroup[] = [];
  try {
    const q = query(
      collection(db, "users", uid, "groups"),
      where("ownerId", "==", uid),
      limit(50)
    );
    const snap = await getDocs(q);
    groups = await Promise.all(
      snap.docs.map(async (docSnap) => {
        const d = docSnap.data();
        const name = (await decryptCloudString(uid, d.name, "group:name")) || "Grupa";
        return {
          id: docSnap.id,
          name,
          createdAt: d.createdAt?.toMillis?.() ?? Date.now(),
          updatedAt: d.updatedAt?.toMillis?.() ?? Date.now(),
        };
      })
    );
    groups.sort((a, b) => a.name.localeCompare(b.name, "pl"));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, groupsPath);
  }

  // 3. Load system prompt presets
  const presetsPath = `users/${uid}/presets`;
  let presets: SystemPromptPreset[] = [];
  try {
    const q = query(
      collection(db, "users", uid, "presets"),
      where("ownerId", "==", uid),
      limit(50)
    );
    const snap = await getDocs(q);
    presets = await Promise.all(
      snap.docs.map(async (docSnap) => {
        const d = docSnap.data();
        const [title, prompt] = await Promise.all([
          decryptCloudString(uid, d.title, "preset:title"),
          decryptCloudString(uid, d.prompt, "preset:prompt"),
        ]);
        return {
          id: docSnap.id,
          title: title || "Szablon",
          prompt,
          updatedAt: d.updatedAt?.toMillis?.() ?? Date.now(),
        };
      })
    );
    presets.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, presetsPath);
  }

  // 4. Load threads metadata (messages fetched lazily for quota efficiency)
  const threadsPath = `users/${uid}/threads`;
  let threads: ChatThread[] = [];
  try {
    const snap = await fetchAllOwned(uid, "users", uid, "threads");
    threads = await Promise.all(
      snap.map(async (docSnap) => {
        const d = docSnap.data();
        const title = (await decryptCloudString(uid, d.title, "thread:title")) || "Rozmowa";
        return {
          id: docSnap.id,
          title,
          groupId: typeof d.groupId === "string" ? d.groupId : "",
          updatedAt:
            typeof d.clientUpdatedAt === "number" ? d.clientUpdatedAt : Date.now(),
          messages: [],
          messagesLoaded: false,
        };
      })
    );
    threads.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, threadsPath);
  }

  return { profile, keys: cloudKeys, groups, presets, threads };
}

export async function loadCloudThreadMessages(
  uid: string,
  threadId: string
): Promise<ChatMessage[]> {
  const cleanThreadId = sanitizeFirestoreId(threadId);
  const path = `users/${uid}/threads/${cleanThreadId}/messages`;
  try {
    const snap = await fetchAllOwned(uid, "users", uid, "threads", cleanThreadId, "messages");
    const loaded = await Promise.all(
      snap.map(async (docSnap) => {
        const d = docSnap.data();
        const [content, attachments, comparisons] = await Promise.all([
          decryptCloudString(uid, d.content, "msg:content"),
          Array.isArray(d.attachments)
            ? Promise.all(
                d.attachments.map(async (att: Record<string, unknown>) => ({
                  ...att,
                  name: (await decryptCloudString(uid, att.name, "msg:att:name")) || "plik",
                  ...(typeof att.textContent === "string"
                    ? {
                        textContent: await decryptCloudString(
                          uid,
                          att.textContent,
                          "msg:att:text"
                        ),
                      }
                    : {}),
                }))
              )
            : Promise.resolve(undefined),
          Array.isArray(d.comparisons)
            ? Promise.all(
                d.comparisons.map(async (c: Record<string, unknown>) => ({
                  ...c,
                  content: await decryptCloudString(uid, c.content, "msg:cmp:content"),
                  ...(typeof c.error === "string"
                    ? { error: await decryptCloudString(uid, c.error, "msg:cmp:error") }
                    : {}),
                }))
              )
            : Promise.resolve(undefined),
        ]);
        return {
          orderIndex: typeof d.orderIndex === "number" ? d.orderIndex : 0,
          msg: {
            id: docSnap.id,
            kind: d.kind,
            content,
            streaming: false,
            meta: d.meta,
            attachments: attachments as ChatMessage["attachments"],
            comparisons: comparisons as ChatMessage["comparisons"],
            selectedCompareId:
              typeof d.selectedCompareId === "string" ? d.selectedCompareId : undefined,
          },
        };
      })
    );
    loaded.sort((a, b) => a.orderIndex - b.orderIndex);
    return loaded.map((item) => item.msg);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveCloudApiKeys(uid: string, keys: ApiKeys): Promise<void> {
  const path = `users/${uid}/secrets/apiKeys`;
  const ref = doc(db, "users", uid, "secrets", "apiKeys");
  const [openai, anthropic, gemini, groq, openrouter, nvidia, mistral] = await Promise.all([
    encryptCloudString(uid, clampString(keys.openai.trim(), 512), "secret:openai"),
    encryptCloudString(uid, clampString(keys.anthropic.trim(), 512), "secret:anthropic"),
    encryptCloudString(uid, clampString(keys.gemini.trim(), 512), "secret:gemini"),
    encryptCloudString(uid, clampString(keys.groq.trim(), 512), "secret:groq"),
    encryptCloudString(uid, clampString(keys.openrouter.trim(), 512), "secret:openrouter"),
    encryptCloudString(uid, clampString(keys.nvidia.trim(), 512), "secret:nvidia"),
    encryptCloudString(uid, clampString(keys.mistral.trim(), 512), "secret:mistral"),
  ]);
  const cleanPayload = {
    openai,
    anthropic,
    gemini,
    groq,
    openrouter,
    nvidia,
    mistral,
    ollamaEnabled: Boolean(keys.ollamaEnabled),
    updatedAt: serverTimestamp(),
  };

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        ...cleanPayload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, cleanPayload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveCloudUserPreferences(
  uid: string,
  partial: Partial<{
    theme: "dark" | "light";
    switchMode: SwitchMode;
    selectedModelId: string;
    systemPrompt: string;
  }>
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, "users", uid);
  const updatePayload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (partial.theme) updatePayload.theme = partial.theme;
  if (partial.switchMode) updatePayload.switchMode = partial.switchMode;
  if (typeof partial.selectedModelId === "string") {
    updatePayload.selectedModelId = clampString(partial.selectedModelId, 160);
  }
  if (typeof partial.systemPrompt === "string") {
    updatePayload.systemPrompt = await encryptCloudString(
      uid,
      clampString(partial.systemPrompt, 8000),
      "profile:systemPrompt"
    );
  }

  try {
    await updateDoc(ref, updatePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveCloudUserProfileFields(
  uid: string,
  patch: { displayName?: string; photoUrl?: string; email?: string }
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, "users", uid);
  const updatePayload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (typeof patch.displayName === "string") {
    updatePayload.displayName = await encryptCloudString(
      uid,
      clampString(patch.displayName.trim() || "Użytkownik", 120),
      "profile:displayName"
    );
  }
  if (typeof patch.photoUrl === "string") {
    updatePayload.photoUrl = await encryptCloudString(
      uid,
      clampString(patch.photoUrl, 24000),
      "profile:photoUrl"
    );
  }
  if (typeof patch.email === "string") {
    updatePayload.email = await encryptCloudString(
      uid,
      clampString(patch.email.trim(), 200),
      "profile:email"
    );
  }
  try {
    await updateDoc(ref, updatePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveCloudGroup(
  uid: string,
  group: ThreadGroup,
  isNew: boolean
): Promise<void> {
  const gid = sanitizeFirestoreId(group.id);
  const path = `users/${uid}/groups/${gid}`;
  const ref = doc(db, "users", uid, "groups", gid);
  const encryptedName = await encryptCloudString(
    uid,
    clampString(group.name.trim() || "Grupa", 80),
    "group:name"
  );
  try {
    if (isNew) {
      await setDoc(ref, {
        ownerId: uid,
        name: encryptedName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: encryptedName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteCloudGroup(
  uid: string,
  groupId: string,
  affectedThreadIds: string[]
): Promise<void> {
  const gid = sanitizeFirestoreId(groupId);
  const path = `users/${uid}/groups/${gid}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "users", uid, "groups", gid));
    for (const tid of affectedThreadIds) {
      const cleanTid = sanitizeFirestoreId(tid);
      batch.update(doc(db, "users", uid, "threads", cleanTid), {
        groupId: "",
        clientUpdatedAt: Date.now(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveCloudPreset(
  uid: string,
  preset: SystemPromptPreset,
  isNew: boolean
): Promise<void> {
  const pid = sanitizeFirestoreId(preset.id);
  const path = `users/${uid}/presets/${pid}`;
  const ref = doc(db, "users", uid, "presets", pid);
  const [encryptedTitle, encryptedPrompt] = await Promise.all([
    encryptCloudString(uid, clampString(preset.title.trim() || "Szablon", 100), "preset:title"),
    encryptCloudString(uid, clampString(preset.prompt.trim() || " ", 8000), "preset:prompt"),
  ]);
  try {
    if (isNew) {
      await setDoc(ref, {
        ownerId: uid,
        title: encryptedTitle,
        prompt: encryptedPrompt,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        title: encryptedTitle,
        prompt: encryptedPrompt,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteCloudPreset(uid: string, presetId: string): Promise<void> {
  const pid = sanitizeFirestoreId(presetId);
  const path = `users/${uid}/presets/${pid}`;
  try {
    await deleteDoc(doc(db, "users", uid, "presets", pid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function ensureCloudThread(uid: string, thread: ChatThread): Promise<void> {
  const tid = sanitizeFirestoreId(thread.id);
  const path = `users/${uid}/threads/${tid}`;
  const ref = doc(db, "users", uid, "threads", tid);
  const encryptedTitle = await encryptCloudString(
    uid,
    clampString(thread.title.trim() || "Nowa rozmowa", 200),
    "thread:title"
  );
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        title: encryptedTitle,
        groupId: thread.groupId ? sanitizeFirestoreId(thread.groupId) : "",
        clientUpdatedAt: thread.updatedAt || Date.now(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        title: encryptedTitle,
        groupId: thread.groupId ? sanitizeFirestoreId(thread.groupId) : "",
        clientUpdatedAt: thread.updatedAt || Date.now(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateCloudThreadMeta(
  uid: string,
  threadId: string,
  patch: { title?: string; groupId?: string; clientUpdatedAt?: number }
): Promise<void> {
  const tid = sanitizeFirestoreId(threadId);
  const path = `users/${uid}/threads/${tid}`;
  const ref = doc(db, "users", uid, "threads", tid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const encryptedTitle = await encryptCloudString(
        uid,
        clampString((patch.title ?? "Nowa rozmowa").trim() || "Nowa rozmowa", 200),
        "thread:title"
      );
      await setDoc(ref, {
        ownerId: uid,
        title: encryptedTitle,
        groupId: patch.groupId ? sanitizeFirestoreId(patch.groupId) : "",
        clientUpdatedAt: patch.clientUpdatedAt ?? Date.now(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    }

    const updateData: Record<string, unknown> = {
      clientUpdatedAt: patch.clientUpdatedAt ?? Date.now(),
      updatedAt: serverTimestamp(),
    };
    if (typeof patch.title === "string") {
      updateData.title = await encryptCloudString(
        uid,
        clampString(patch.title.trim() || "Nowa rozmowa", 200),
        "thread:title"
      );
    }
    if (typeof patch.groupId === "string") {
      updateData.groupId = patch.groupId ? sanitizeFirestoreId(patch.groupId) : "";
    }
    await updateDoc(ref, updateData);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCloudThread(uid: string, threadId: string): Promise<void> {
  const tid = sanitizeFirestoreId(threadId);
  const path = `users/${uid}/threads/${tid}`;
  try {
    const messages = await fetchAllOwned(uid, "users", uid, "threads", tid, "messages");
    await commitInChunks(messages.map((m) => (batch: WriteBatch) => batch.delete(m.ref)));
    await deleteDoc(doc(db, "users", uid, "threads", tid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function syncCloudThreadFull(
  uid: string,
  thread: ChatThread,
  removedMessageIds: string[] = []
): Promise<void> {
  const tid = sanitizeFirestoreId(thread.id);
  await ensureCloudThread(uid, thread);

  const path = `users/${uid}/threads/${tid}/messages`;
  try {
    const existing = await fetchAllOwned(uid, "users", uid, "threads", tid, "messages");
    const existingIds = new Set(existing.map((d) => d.id));
    const keptIds = new Set(thread.messages.map((m) => sanitizeFirestoreId(m.id)));
    // Kasujemy tylko to, co aplikacja jawnie usunęła — nigdy "wszystko, czego nie ma w pamięci".
    const ops: Array<(batch: WriteBatch) => void> = removedMessageIds
      .map((id) => sanitizeFirestoreId(id))
      .filter((id) => existingIds.has(id) && !keptIds.has(id))
      .map((id) => (batch) => batch.delete(doc(db, "users", uid, "threads", tid, "messages", id)));

    const messagePayloads = await Promise.all(
      thread.messages.map(async (msg, i) => {
        const mid = sanitizeFirestoreId(msg.id);
        const ref = doc(db, "users", uid, "threads", tid, "messages", mid);
        const isExisting = existingIds.has(mid);
        const payload = await buildMessagePayload(uid, tid, msg, i, !isExisting);
        if (isExisting) {
          delete payload.ownerId;
          delete payload.threadId;
        }
        return { ref, isExisting, payload };
      })
    );
    for (const item of messagePayloads) {
      if (item.isExisting) {
        ops.push((batch) => batch.update(item.ref, item.payload));
      } else {
        ops.push((batch) => batch.set(item.ref, item.payload));
      }
    }
    await commitInChunks(ops);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export interface CloudExtras {
  payload: string;
  clientUpdatedAt: number;
}

export async function loadCloudExtras(uid: string): Promise<CloudExtras | null> {
  const path = `users/${uid}/extras/workspace`;
  try {
    const snap = await getDoc(doc(db, "users", uid, "extras", "workspace"));
    if (!snap.exists()) return null;
    const data = snap.data();
    const payload = await decryptCloudString(uid, data.payload, "extras:workspace");
    if (!payload) return null;
    return { payload, clientUpdatedAt: Number(data.clientUpdatedAt) || 0 };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
    return null;
  }
}

export async function saveCloudExtras(uid: string, payloadJson: string, clientUpdatedAt: number): Promise<void> {
  const path = `users/${uid}/extras/workspace`;
  const ref = doc(db, "users", uid, "extras", "workspace");
  const payload = await encryptCloudString(uid, payloadJson, "extras:workspace");
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, { ownerId: uid, payload, clientUpdatedAt, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    } else {
      await updateDoc(ref, { payload, clientUpdatedAt, updatedAt: serverTimestamp() });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export interface SharedDoc {
  title: string;
  payload: string;
}

export async function createSharedDoc(uid: string, shareId: string, title: string, payload: string): Promise<void> {
  const path = `shared/${shareId}`;
  try {
    await setDoc(doc(db, "shared", shareId), { ownerId: uid, title: title.slice(0, 200), payload, createdAt: serverTimestamp() });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadSharedDoc(shareId: string): Promise<SharedDoc | null> {
  const path = `shared/${shareId}`;
  try {
    const snap = await getDoc(doc(db, "shared", shareId));
    if (!snap.exists()) return null;
    const d = snap.data();
    return typeof d.payload === "string" ? { title: String(d.title ?? ""), payload: d.payload } : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
    return null;
  }
}

export async function deleteSharedDoc(shareId: string): Promise<void> {
  const path = `shared/${shareId}`;
  try {
    await deleteDoc(doc(db, "shared", shareId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
