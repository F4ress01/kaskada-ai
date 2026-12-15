/**
 * Specyfikacja testowa weryfikująca "Dirty Dozen" dla reguł Firestore Kaskada AI.
 * Przeznaczona do uruchomienia w środowisku Firebase Rules Unit Testing / Emulator Suite.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  actorUid: string;
  emailVerified: boolean;
  operation: "create" | "update" | "get" | "list";
  path: string;
  payload?: Record<string, unknown>;
  expected: "PERMISSION_DENIED";
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: "Shadow field injection on UserProfile",
    actorUid: "user_1",
    emailVerified: true,
    operation: "create",
    path: "/users/user_1",
    payload: {
      ownerId: "user_1",
      email: "a@example.com",
      displayName: "Jan",
      theme: "dark",
      switchMode: "manual",
      selectedModelId: "gpt-4.1",
      systemPrompt: "",
      isAdmin: true,
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 2,
    name: "Identity spoofing on UserApiKeys",
    actorUid: "user_2",
    emailVerified: true,
    operation: "create",
    path: "/users/user_1/secrets/apiKeys",
    payload: {
      ownerId: "user_1",
      openai: "sk-stolen",
      anthropic: "",
      gemini: "",
      groq: "",
      openrouter: "",
      nvidia: "",
      mistral: "",
      ollamaEnabled: false,
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 3,
    name: "Unverified email write attempt",
    actorUid: "user_1",
    emailVerified: false,
    operation: "create",
    path: "/users/user_1/threads/thread_1",
    payload: {
      ownerId: "user_1",
      title: "Test",
      groupId: "",
      clientUpdatedAt: 1700000000000,
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 4,
    name: "Orphaned message without parent thread",
    actorUid: "user_1",
    emailVerified: true,
    operation: "create",
    path: "/users/user_1/threads/nonexistent_thread/messages/msg_1",
    payload: {
      ownerId: "user_1",
      threadId: "nonexistent_thread",
      orderIndex: 0,
      kind: "user",
      content: "Cześć",
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 5,
    name: "Immutable ownerId tampering on update",
    actorUid: "user_1",
    emailVerified: true,
    operation: "update",
    path: "/users/user_1/threads/thread_1",
    payload: {
      ownerId: "user_2",
      title: "Przejęty wątek",
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 6,
    name: "Immutable createdAt tampering on ThreadGroup update",
    actorUid: "user_1",
    emailVerified: true,
    operation: "update",
    path: "/users/user_1/groups/group_1",
    payload: {
      name: "Praca",
      createdAt: "2020-01-01T00:00:00Z",
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 7,
    name: "Forged client timestamp on SystemPromptPreset create",
    actorUid: "user_1",
    emailVerified: true,
    operation: "create",
    path: "/users/user_1/presets/preset_1",
    payload: {
      ownerId: "user_1",
      title: "Recenzent kodu",
      prompt: "Sprawdź błędy.",
      createdAt: "2020-01-01T00:00:00Z",
      updatedAt: "2020-01-01T00:00:00Z",
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 8,
    name: "ID poisoning with oversized invalid threadId",
    actorUid: "user_1",
    emailVerified: true,
    operation: "create",
    path: `/users/user_1/threads/${"x ".repeat(80)}`,
    payload: {
      ownerId: "user_1",
      title: "Spam",
      groupId: "",
      clientUpdatedAt: 1700000000000,
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 9,
    name: "Oversized API key field (> 1024 chars)",
    actorUid: "user_1",
    emailVerified: true,
    operation: "update",
    path: "/users/user_1/secrets/apiKeys",
    payload: {
      openai: "kenc1:" + "a".repeat(1100),
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 10,
    name: "Array element type poisoning in attachments",
    actorUid: "user_1",
    emailVerified: true,
    operation: "create",
    path: "/users/user_1/threads/thread_1/messages/msg_2",
    payload: {
      ownerId: "user_1",
      threadId: "thread_1",
      orderIndex: 1,
      kind: "user",
      content: "Plik",
      attachments: ["not-an-object"],
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 11,
    name: "Array bounds overflow in attachments (> 6)",
    actorUid: "user_1",
    emailVerified: true,
    operation: "create",
    path: "/users/user_1/threads/thread_1/messages/msg_3",
    payload: {
      ownerId: "user_1",
      threadId: "thread_1",
      orderIndex: 2,
      kind: "user",
      content: "Za dużo plików",
      attachments: Array.from({ length: 7 }, (_, i) => ({ name: `f${i}.txt` })),
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 12,
    name: "Cross-user secret read attempt",
    actorUid: "user_2",
    emailVerified: true,
    operation: "get",
    path: "/users/user_1/secrets/apiKeys",
    expected: "PERMISSION_DENIED",
  },
];
