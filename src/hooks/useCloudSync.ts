import { applyExtras, collectExtras, decideExtrasSync, EXTRAS_EVENT, getExtrasTs } from "../utils/extras";
import { useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth } from "../firebase";
import {
  loadCloudThreadMessages,
  loadCloudExtras,
  loadUserCloudData,
  saveCloudExtras,
  saveCloudUserPreferences,
  syncCloudThreadFull,
} from "../services/firebaseSync";
import type {
  ApiKeys,
  ChatThread,
  SwitchMode,
  SystemPromptPreset,
  ThreadGroup,
} from "../types";
import { addPendingDeletes, clearPendingDeletes, withoutPendingDeletes } from "../utils/pendingDeletes";
import {
  claimLocalData,
  loadProfileName,
  loadProfilePhoto,
  saveCustomPresets,
  saveGroups,
  saveKeys,
  saveProfileName,
  saveProfilePhoto,
  saveSystemPrompt,
} from "../utils/storage";

interface UseCloudSyncOptions {
  theme: "dark" | "light";
  setTheme: Dispatch<SetStateAction<"dark" | "light">>;
  switchMode: SwitchMode;
  setSwitchMode: Dispatch<SetStateAction<SwitchMode>>;
  selectedModelId: string | null;
  setSelectedModelId: Dispatch<SetStateAction<string | null>>;
  systemPrompt: string;
  setSystemPrompt: Dispatch<SetStateAction<string>>;
  keys: ApiKeys;
  setKeys: Dispatch<SetStateAction<ApiKeys>>;
  setGroups: Dispatch<SetStateAction<ThreadGroup[]>>;
  setCustomPresets: Dispatch<SetStateAction<SystemPromptPreset[]>>;
  threads: ChatThread[];
  setThreads: Dispatch<SetStateAction<ChatThread[]>>;
  threadsRef: MutableRefObject<ChatThread[]>;
  setActiveThreadId: Dispatch<SetStateAction<string | null>>;
  setLoadingThreadMessagesId: Dispatch<SetStateAction<string | null>>;
  setAttachmentNotice: Dispatch<SetStateAction<string>>;
}

export function useCloudSync({
  theme,
  setTheme,
  switchMode,
  setSwitchMode,
  selectedModelId,
  setSelectedModelId,
  systemPrompt,
  setSystemPrompt,
  keys,
  setKeys,
  setGroups,
  setCustomPresets,
  threads,
  setThreads,
  threadsRef,
  setActiveThreadId,
  setLoadingThreadMessagesId,
  setAttachmentNotice,
}: UseCloudSyncOptions) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [accountNotice, setAccountNotice] = useState("");
  const [profileName, setProfileName] = useState<string>(() => loadProfileName());
  const [profilePhotoUrl, setProfilePhotoUrl] = useState<string>(() => loadProfilePhoto());
  const [searchingCloud, setSearchingCloud] = useState(false);

  const prefsSyncTimerRef = useRef<number | null>(null);
  const pendingSyncRef = useRef<Array<{ threadId: string; removed: string[] }>>([]);
  const [syncTick, setSyncTick] = useState(0);

  const canCloudSync = Boolean(authReady && user && user.emailVerified);
  const unsearchedThreads = threads.filter((t) => t.messagesLoaded === false);

  const hydrateUserFromCloud = async (targetUser: User) => {
    if (!targetUser.emailVerified) {
      setProfileName((prev) => targetUser.displayName || prev || "Użytkownik");
      if (targetUser.photoURL) {
        setProfilePhotoUrl((prev) => prev || targetUser.photoURL || "");
      }
      setAccountNotice(
        "Potwierdź adres e-mail linkiem z wiadomości, aby włączyć synchronizację w chmurze."
      );
      setLoadingThreadMessagesId(null);
      return;
    }

    try {
      setAuthBusy(true);
      setAccountNotice("Synchronizuję konto...");
      const cloud = await loadUserCloudData(targetUser, {
        displayName: profileName,
        photoUrl: profilePhotoUrl,
        theme,
        switchMode,
        selectedModelId,
        systemPrompt,
        keys,
      });

      if (cloud.profile) {
        setProfileName(cloud.profile.displayName || targetUser.displayName || "Użytkownik");
        setProfilePhotoUrl(cloud.profile.photoUrl || targetUser.photoURL || "");
        setTheme(cloud.profile.theme);
        setSwitchMode(cloud.profile.switchMode);
        setSelectedModelId(cloud.profile.selectedModelId);
        setSystemPrompt(cloud.profile.systemPrompt);
        saveSystemPrompt(cloud.profile.systemPrompt);
      }
      if (cloud.keys) {
        setKeys(cloud.keys);
        saveKeys(cloud.keys);
      }
      try {
        const remote = await loadCloudExtras(targetUser.uid);
        const action = decideExtrasSync(getExtrasTs(), remote ? remote.clientUpdatedAt : null);
        if (action === "pull" && remote) applyExtras(remote.payload, remote.clientUpdatedAt);
        else if (action === "push") await saveCloudExtras(targetUser.uid, collectExtras(), getExtrasTs());
      } catch {
        // projekty/pamięć zostają lokalne, reszta synchronizacji działa dalej
      }
      setGroups(cloud.groups);
      saveGroups(cloud.groups);
      setCustomPresets(cloud.presets);
      saveCustomPresets(cloud.presets);

      if (cloud.threads.length > 0) {
        const firstId = cloud.threads[0].id;
        setThreads(cloud.threads);
        setActiveThreadId(firstId);
        setLoadingThreadMessagesId(firstId);
        const firstMsgs = withoutPendingDeletes(
          firstId,
          await loadCloudThreadMessages(targetUser.uid, firstId)
        );
        setThreads((prev) =>
          prev.map((t) =>
            t.id === firstId ? { ...t, messages: firstMsgs, messagesLoaded: true } : t
          )
        );
        setLoadingThreadMessagesId(null);
      } else {
        setThreads([]);
        setActiveThreadId(null);
        setLoadingThreadMessagesId(null);
      }
      setAccountNotice("Zsynchronizowano z kontem.");
    } catch (err) {
      setAccountNotice(
        err instanceof Error ? err.message : "Błąd synchronizacji z kontem."
      );
    } finally {
      setAuthBusy(false);
      setLoadingThreadMessagesId(null);
    }
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setAccountNotice("");
        setLoadingThreadMessagesId(null);
        return;
      }
      if (claimLocalData(nextUser.uid)) {
        window.location.reload();
        return;
      }
      await hydrateUserFromCloud(nextUser);
    });
    return () => unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!canCloudSync || !user) return;
    let timer = 0;
    const onChange = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void saveCloudExtras(user.uid, collectExtras(), getExtrasTs()).catch(() => {});
      }, 2500);
    };
    window.addEventListener(EXTRAS_EVENT, onChange);
    return () => {
      window.removeEventListener(EXTRAS_EVENT, onChange);
      window.clearTimeout(timer);
    };
  }, [canCloudSync, user]);

  useEffect(() => {
    saveProfileName(profileName);
  }, [profileName]);

  useEffect(() => {
    saveProfilePhoto(profilePhotoUrl);
  }, [profilePhotoUrl]);

  const scheduleCloudPrefSync = (
    partial: Partial<{
      theme: "dark" | "light";
      switchMode: SwitchMode;
      selectedModelId: string;
      systemPrompt: string;
    }>
  ) => {
    if (!canCloudSync || !user) return;
    if (prefsSyncTimerRef.current) {
      window.clearTimeout(prefsSyncTimerRef.current);
    }
    prefsSyncTimerRef.current = window.setTimeout(() => {
      void saveCloudUserPreferences(user.uid, partial).catch(() => {});
    }, 800);
  };

  const syncThreadAfterTurn = (threadId: string, removedMessageIds: string[] = []) => {
    if (!canCloudSync || !user) return;
    pendingSyncRef.current.push({ threadId, removed: [...removedMessageIds] });
    setSyncTick((n) => n + 1);
  };

  useEffect(() => {
    if (!canCloudSync || !user) return;
    for (const job of pendingSyncRef.current.splice(0)) {
      const removed = addPendingDeletes(job.threadId, job.removed);
      const latest = threadsRef.current.find((t) => t.id === job.threadId);
      if (!latest) continue;
      const messages = latest.messages.map((m) => ({ ...m, streaming: false }));
      syncCloudThreadFull(user.uid, { ...latest, messages }, removed)
        .then(() => clearPendingDeletes(job.threadId, removed))
        .catch(() => {});
    }
  }, [syncTick, canCloudSync, user, threadsRef]);

  const loadThreadsForSearch = async () => {
    if (!user) return;
    setSearchingCloud(true);
    try {
      for (const thread of unsearchedThreads) {
        const loaded = withoutPendingDeletes(
          thread.id,
          await loadCloudThreadMessages(user.uid, thread.id)
        );
        setThreads((prev) =>
          prev.map((t) =>
            t.id === thread.id && t.messagesLoaded === false
              ? { ...t, messages: loaded, messagesLoaded: true }
              : t
          )
        );
      }
    } catch {
      setAttachmentNotice("Nie udało się pobrać wszystkich rozmów z chmury.");
    } finally {
      setSearchingCloud(false);
    }
  };

  return {
    user,
    setUser,
    authReady,
    authBusy,
    setAuthBusy,
    accountNotice,
    setAccountNotice,
    profileName,
    setProfileName,
    profilePhotoUrl,
    setProfilePhotoUrl,
    canCloudSync,
    unsearchedThreads,
    searchingCloud,
    hydrateUserFromCloud,
    scheduleCloudPrefSync,
    syncThreadAfterTurn,
    loadThreadsForSearch,
  };
}
