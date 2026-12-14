import { getApps, initializeApp } from "firebase/app";
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  GithubAuthProvider,
  GoogleAuthProvider,
  inMemoryPersistence,
  linkWithPopup,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  verifyBeforeUpdateEmail,
} from "firebase/auth";
export { GithubAuthProvider };
import { doc, getDocFromServer, getFirestore } from "firebase/firestore";
import firebaseConfig from "../firebase-applet-config.json";

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

const GITHUB_HELPER_APP_NAME = "github-oauth-switcher";

function getGithubOAuthHelperAuth() {
  const existing = getApps().find((a) => a.name === GITHUB_HELPER_APP_NAME);
  const helperApp = existing ?? initializeApp(firebaseConfig, GITHUB_HELPER_APP_NAME);
  return getAuth(helperApp);
}

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

const githubProvider = new GithubAuthProvider();
githubProvider.addScope("read:user");
githubProvider.addScope("user:email");

export function formatFirebaseAuthError(err: unknown): string {
  const code =
    err && typeof err === "object" && "code" in err
      ? String((err as { code?: unknown }).code || "")
      : "";

  switch (code) {
    case "auth/operation-not-allowed":
      return "Ta metoda logowania nie jest jeszcze włączona w Firebase Authentication (konsola Firebase → Authentication → Sign-in method).";
    case "auth/unauthorized-domain":
      return "Ta domena aplikacji nie jest jeszcze dodana do autoryzowanych domen w Firebase Authentication.";
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return "Okno logowania zostało zamknięte przed zakończeniem.";
    case "auth/account-exists-with-different-credential":
      return "Konto z tym adresem e-mail jest już powiązane z inną metodą logowania (np. Google). Zaloguj się przez pierwotnego dostawcę.";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Nieprawidłowy adres e-mail lub hasło.";
    case "auth/invalid-email":
      return "Podaj poprawny adres e-mail.";
    case "auth/email-already-in-use":
      return "Konto z tym adresem e-mail już istnieje.";
    case "auth/weak-password":
      return "Hasło musi mieć co najmniej 6 znaków.";
    case "auth/requires-recent-login":
      return "REAUTH_REQUIRED";
    case "auth/too-many-requests":
      return "Zbyt wiele prób. Odczekaj chwilę i spróbuj ponownie.";
    default:
      return err instanceof Error ? err.message : "Wystąpił błąd uwierzytelniania.";
  }
}

export async function signInWithGooglePopup() {
  return signInWithPopup(auth, googleProvider);
}

export async function signInWithGithubPopup(forceSwitch = false) {
  if (!forceSwitch) {
    return signInWithPopup(auth, githubProvider);
  }
  const freshProvider = new GithubAuthProvider();
  freshProvider.addScope("read:user");
  freshProvider.addScope("user:email");
  freshProvider.setCustomParameters({ allow_signup: "true", prompt: "consent" });
  return signInWithPopup(auth, freshProvider);
}

/**
 * Token OAuth z zakresem "repo" (commity, gałęzie, PR). Nie przełącza zalogowanego konta:
 * dołącza GitHub do bieżącego użytkownika albo pobiera token wybranego konta GitHub.
 */
export async function getGithubRepoToken(options?: {
  switchAccount?: boolean;
}): Promise<string | null> {
  const provider = new GithubAuthProvider();
  provider.addScope("repo");
  provider.setCustomParameters({ allow_signup: "true", prompt: "consent" });
  const user = auth.currentUser;

  if (user && options?.switchAccount) {
    const helperAuth = getGithubOAuthHelperAuth();
    await setPersistence(helperAuth, inMemoryPersistence).catch(() => {});
    try {
      const result = await signInWithPopup(helperAuth, provider);
      return GithubAuthProvider.credentialFromResult(result)?.accessToken ?? null;
    } finally {
      await signOut(helperAuth).catch(() => {});
    }
  }

  try {
    const result = !user
      ? await signInWithPopup(auth, provider)
      : user.providerData.some((p) => p.providerId === "github.com")
        ? await reauthenticateWithPopup(user, provider)
        : await linkWithPopup(user, provider);
    return GithubAuthProvider.credentialFromResult(result)?.accessToken ?? null;
  } catch (err) {
    // Konto GitHub należy do innego użytkownika albo jest już powiązane — token OAuth i tak bywa ważny.
    const code = (err as { code?: string }).code;
    if (
      code === "auth/credential-already-in-use" ||
      code === "auth/user-mismatch" ||
      code === "auth/provider-already-linked"
    ) {
      const token = GithubAuthProvider.credentialFromError(err as never)?.accessToken;
      if (token) return token;
    }
    throw err;
  }
}

export async function signInWithEmail(email: string, password: string) {
  return signInWithEmailAndPassword(auth, email.trim(), password);
}

export async function registerWithEmail(email: string, password: string, displayName: string) {
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const cleanName = displayName.trim().slice(0, 120);
  if (cleanName) {
    await updateProfile(cred.user, { displayName: cleanName });
  }
  await sendEmailVerification(cred.user).catch(() => {});
  return cred;
}

export async function sendPasswordReset(email: string) {
  return sendPasswordResetEmail(auth, email.trim());
}

export async function resendVerificationEmail() {
  if (!auth.currentUser) throw new Error("Brak zalogowanego użytkownika.");
  await sendEmailVerification(auth.currentUser);
}

export async function updateAuthProfileDetails(patch: {
  displayName?: string;
  photoURL?: string | null;
}) {
  if (!auth.currentUser) return;
  const payload: { displayName?: string; photoURL?: string | null } = {};
  if (typeof patch.displayName === "string") {
    payload.displayName = patch.displayName.trim().slice(0, 120);
  }
  if (patch.photoURL !== undefined) {
    // Firebase Auth photoURL supports standard URLs cleanly; large data URLs live in Firestore
    if (patch.photoURL === null || patch.photoURL === "") {
      payload.photoURL = "";
    } else if (/^https?:\/\//i.test(patch.photoURL) && patch.photoURL.length <= 2000) {
      payload.photoURL = patch.photoURL;
    }
  }
  if (Object.keys(payload).length > 0) {
    await updateProfile(auth.currentUser, payload);
  }
}

export async function requestAccountEmailChange(
  newEmail: string,
  currentPassword?: string
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error("Zaloguj się, aby zmienić adres e-mail.");
  const cleanEmail = newEmail.trim();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error("Podaj poprawny nowy adres e-mail.");
  }

  try {
    await verifyBeforeUpdateEmail(user, cleanEmail);
  } catch (err) {
    const formatted = formatFirebaseAuthError(err);
    if (formatted !== "REAUTH_REQUIRED") {
      throw new Error(formatted);
    }

    const providerIds = user.providerData.map((p) => p.providerId);
    if (providerIds.includes("password")) {
      if (!currentPassword) {
        throw new Error("REAUTH_PASSWORD_REQUIRED");
      }
      if (!user.email) {
        throw new Error("Brak obecnego adresu e-mail do ponownej weryfikacji.");
      }
      const cred = EmailAuthProvider.credential(user.email, currentPassword);
      await reauthenticateWithCredential(user, cred);
    } else if (providerIds.includes("github.com")) {
      await reauthenticateWithPopup(user, githubProvider);
    } else {
      await reauthenticateWithPopup(user, googleProvider);
    }
    await verifyBeforeUpdateEmail(user, cleanEmail);
  }
}

export async function signOutFirebase() {
  return signOut(auth);
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
  }
}

void testConnection();

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
