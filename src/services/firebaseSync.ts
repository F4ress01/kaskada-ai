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

function buildStrictAttachments(msg: ChatMessage): Array<Record<string, unknown>> | undefined {
  if (!msg.attachments || msg.attachments.length === 0) return undefined;
  return msg.attachments.slice(0, 6).map((att) => {
    const clean: Record<string, unknown> = {
      id: sanitizeFirestoreId(att.id),
      name: clampString(att.name || "plik", 200),
      mimeType: clampString(att.mimeType || "application/octet-stream", 120),
      kind: att.kind === "image" ? "image" : "text",
      size: typeof att.size === "number" && att.size >= 0 ? att.size : 0,
    };
    if (att.kind === "text" && typeof att.textContent === "string") {
      clean.textContent = clampAttachmentText(att.textContent, CLOUD_TEXT_LIMIT);
    }
    return clean;
  });
}

function buildStrictComparisons(
  comparisons: ComparisonEntry[] | undefined
): Array<Record<string, unknown>> | undefined {
  if (!comparisons || comparisons.length === 0) return undefined;
  return comparisons.slice(0, 4).map((c) => {
    const item: Record<string, unknown> = {
      id: sanitizeFirestoreId(c.id),
      modelId: clampString(c.modelId || "unknown", 160),
      modelName: clampString(c.modelName || "Model AI", 160),
      provider: clampString(c.provider || "openai", 40),
      content: clampString(c.content || "", 100000),
    };
    if (typeof c.error === "string" && c.error.trim()) {
      item.error = clampString(c.error, 1000);
    }
    const cleanMeta = buildStrictMeta(c.meta);
    if (cleanMeta) {
      item.meta = cleanMeta;
    }
    return item;
  });
}

function buildMessagePayload(
  uid: string,
  threadId: string,
  msg: ChatMessage,
  orderIndex: number,
  isCreate: boolean
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    ownerId: uid,
    threadId,
    orderIndex: Math.max(0, Math.min(100000, orderIndex)),
    kind: msg.kind,
    content: clampString(msg.content || "", 100000),
    updatedAt: serverTimestamp(),
  };
  if (isCreate) {
    payload.createdAt = serverTimestamp();
  }
  const cleanMeta = buildStrictMeta(msg.meta);
  if (cleanMeta) payload.meta = cleanMeta;
  const cleanAttachments = buildStrictAttachments(msg);
  if (cleanAttachments) payload.attachments = cleanAttachments;
  const cleanComparisons = buildStrictComparisons(msg.comparisons);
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
      const initialName = clampString(
        user.displayName || localDefaults.displayName || "Użytkownik",
        120
      );
      const initialPhoto = clampString(
        localDefaults.photoUrl || user.photoURL || "",
        24000
      );
      await setDoc(ref, {
        ownerId: uid,
        email: clampString(user.email || "", 200),
        displayName: initialName,
        ...(initialPhoto ? { photoUrl: initialPhoto } : {}),
        theme: localDefaults.theme,
        switchMode: localDefaults.switchMode,
        selectedModelId: clampString(localDefaults.selectedModelId || "", 160),
        systemPrompt: clampString(localDefaults.systemPrompt || "", 8000),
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
    const nextEmail = clampString(user.email || "", 200);
    const storedName = typeof data.displayName === "string" ? data.displayName.trim() : "";
    const nextName = clampString(storedName || user.displayName || "Użytkownik", 120);
    const storedPhoto = typeof data.photoUrl === "string" ? data.photoUrl : "";
    const fallbackPhoto = clampString(user.photoURL || "", 24000);
    const resolvedPhoto = storedPhoto || fallbackPhoto;

    const patch: Record<string, unknown> = {};
    if (data.email !== nextEmail) patch.email = nextEmail;
    if (!storedName && data.displayName !== nextName) patch.displayName = nextName;
    if (!storedPhoto && resolvedPhoto) patch.photoUrl = resolvedPhoto;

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
      systemPrompt: typeof data.systemPrompt === "string" ? data.systemPrompt : "",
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
      cloudKeys = {
        openai: typeof d.openai === "string" ? d.openai : "",
        anthropic: typeof d.anthropic === "string" ? d.anthropic : "",
        gemini: typeof d.gemini === "string" ? d.gemini : "",
        groq: typeof d.groq === "string" ? d.groq : "",
        openrouter: typeof d.openrouter === "string" ? d.openrouter : "",
        nvidia: typeof d.nvidia === "string" ? d.nvidia : "",
        mistral: typeof d.mistral === "string" ? d.mistral : "",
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
  const groups: ThreadGroup[] = [];
  try {
    const q = query(
      collection(db, "users", uid, "groups"),
      where("ownerId", "==", uid),
      limit(50)
    );
    const snap = await getDocs(q);
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      groups.push({
        id: docSnap.id,
        name: typeof d.name === "string" ? d.name : "Grupa",
        createdAt: d.createdAt?.toMillis?.() ?? Date.now(),
        updatedAt: d.updatedAt?.toMillis?.() ?? Date.now(),
      });
    });
    groups.sort((a, b) => a.name.localeCompare(b.name, "pl"));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, groupsPath);
  }

  // 3. Load system prompt presets
  const presetsPath = `users/${uid}/presets`;
  const presets: SystemPromptPreset[] = [];
  try {
    const q = query(
      collection(db, "users", uid, "presets"),
      where("ownerId", "==", uid),
      limit(50)
    );
    const snap = await getDocs(q);
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      presets.push({
        id: docSnap.id,
        title: typeof d.title === "string" ? d.title : "Szablon",
        prompt: typeof d.prompt === "string" ? d.prompt : "",
        updatedAt: d.updatedAt?.toMillis?.() ?? Date.now(),
      });
    });
    presets.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, presetsPath);
  }

  // 4. Load threads metadata (messages fetched lazily for quota efficiency)
  const threadsPath = `users/${uid}/threads`;
  const threads: ChatThread[] = [];
  try {
    const snap = await fetchAllOwned(uid, "users", uid, "threads");
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      threads.push({
        id: docSnap.id,
        title: typeof d.title === "string" ? d.title : "Rozmowa",
        groupId: typeof d.groupId === "string" ? d.groupId : "",
        updatedAt:
          typeof d.clientUpdatedAt === "number" ? d.clientUpdatedAt : Date.now(),
        messages: [],
        messagesLoaded: false,
      });
    });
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
    const loaded: Array<{ orderIndex: number; msg: ChatMessage }> = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      loaded.push({
        orderIndex: typeof d.orderIndex === "number" ? d.orderIndex : 0,
        msg: {
          id: docSnap.id,
          kind: d.kind,
          content: typeof d.content === "string" ? d.content : "",
          streaming: false,
          meta: d.meta,
          attachments: Array.isArray(d.attachments) ? d.attachments : undefined,
          comparisons: Array.isArray(d.comparisons) ? d.comparisons : undefined,
          selectedCompareId:
            typeof d.selectedCompareId === "string" ? d.selectedCompareId : undefined,
        },
      });
    });
    loaded.sort((a, b) => a.orderIndex - b.orderIndex);
    return loaded.map((item) => item.msg);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveCloudApiKeys(uid: string, keys: ApiKeys): Promise<void> {
  const path = `users/${uid}/secrets/apiKeys`;
  const ref = doc(db, "users", uid, "secrets", "apiKeys");
  const cleanPayload = {
    openai: clampString(keys.openai.trim(), 512),
    anthropic: clampString(keys.anthropic.trim(), 512),
    gemini: clampString(keys.gemini.trim(), 512),
    groq: clampString(keys.groq.trim(), 512),
    openrouter: clampString(keys.openrouter.trim(), 512),
    nvidia: clampString(keys.nvidia.trim(), 512),
    mistral: clampString(keys.mistral.trim(), 512),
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
    updatePayload.systemPrompt = clampString(partial.systemPrompt, 8000);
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
    updatePayload.displayName = clampString(patch.displayName.trim() || "Użytkownik", 120);
  }
  if (typeof patch.photoUrl === "string") {
    updatePayload.photoUrl = clampString(patch.photoUrl, 24000);
  }
  if (typeof patch.email === "string") {
    updatePayload.email = clampString(patch.email.trim(), 200);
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
  try {
    if (isNew) {
      await setDoc(ref, {
        ownerId: uid,
        name: clampString(group.name.trim() || "Grupa", 80),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: clampString(group.name.trim() || "Grupa", 80),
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
  try {
    if (isNew) {
      await setDoc(ref, {
        ownerId: uid,
        title: clampString(preset.title.trim() || "Szablon", 100),
        prompt: clampString(preset.prompt.trim() || " ", 8000),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        title: clampString(preset.title.trim() || "Szablon", 100),
        prompt: clampString(preset.prompt.trim() || " ", 8000),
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
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        title: clampString(thread.title.trim() || "Nowa rozmowa", 200),
        groupId: thread.groupId ? sanitizeFirestoreId(thread.groupId) : "",
        clientUpdatedAt: thread.updatedAt || Date.now(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        title: clampString(thread.title.trim() || "Nowa rozmowa", 200),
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
      await setDoc(ref, {
        ownerId: uid,
        title: clampString((patch.title ?? "Nowa rozmowa").trim() || "Nowa rozmowa", 200),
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
      updateData.title = clampString(patch.title.trim() || "Nowa rozmowa", 200);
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

    thread.messages.forEach((msg, i) => {
      const mid = sanitizeFirestoreId(msg.id);
      const ref = doc(db, "users", uid, "threads", tid, "messages", mid);
      if (existingIds.has(mid)) {
        const updatePayload = buildMessagePayload(uid, tid, msg, i, false);
        delete updatePayload.ownerId;
        delete updatePayload.threadId;
        ops.push((batch) => batch.update(ref, updatePayload));
      } else {
        ops.push((batch) => batch.set(ref, buildMessagePayload(uid, tid, msg, i, true)));
      }
    });
    await commitInChunks(ops);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
