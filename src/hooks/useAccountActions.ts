import type { MutableRefObject } from "react";
import type { User } from "firebase/auth";
import {
auth,
formatFirebaseAuthError,
registerWithEmail,
requestAccountEmailChange,
resendVerificationEmail,
sendPasswordReset,
signInWithEmail,
signInWithGithubPopup,
signInWithGooglePopup,
signOutFirebase,
updateAuthProfileDetails,
} from "../firebase";
import { saveCloudUserProfileFields } from "../services/firebaseSync";
import { clearUserData } from "../utils/storage";

interface AccountDeps {
  user: User | null;
  canCloudSync: boolean;
  abortRef: MutableRefObject<AbortController | null>;
  setUser: (user: User | null) => void;
  setAuthBusy: (busy: boolean) => void;
  setAccountNotice: (notice: string) => void;
  setProfileName: (name: string) => void;
  setProfilePhotoUrl: (url: string) => void;
  hydrateUserFromCloud: (user: User) => Promise<void>;
}

/** Logowanie, profil i wylogowanie. */
export function useAccountActions({
  user,
  canCloudSync,
  abortRef,
  setUser,
  setAuthBusy,
  setAccountNotice,
  setProfileName,
  setProfilePhotoUrl,
  hydrateUserFromCloud,
}: AccountDeps) {
  const handleGoogleSignIn = async () => {
    setAuthBusy(true);
    setAccountNotice("");
    try {
      await signInWithGooglePopup();
    } catch (err) {
      setAccountNotice(formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGithubSignIn = async (forceSwitch = false) => {
    setAuthBusy(true);
    setAccountNotice("");
    try {
      await signInWithGithubPopup(forceSwitch);
    } catch (err) {
      setAccountNotice(formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleEmailSignIn = async (email: string, password: string) => {
    setAuthBusy(true);
    setAccountNotice("");
    try {
      await signInWithEmail(email, password);
    } catch (err) {
      throw new Error(formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleEmailRegister = async (email: string, password: string, displayName: string) => {
    setAuthBusy(true);
    setAccountNotice("");
    try {
      await registerWithEmail(email, password, displayName);
      if (displayName.trim()) {
        setProfileName(displayName.trim().slice(0, 120));
      }
    } catch (err) {
      throw new Error(formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleResetPassword = async (email: string) => {
    setAuthBusy(true);
    try {
      await sendPasswordReset(email);
    } catch (err) {
      throw new Error(formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleResendVerification = async () => {
    setAuthBusy(true);
    try {
      await resendVerificationEmail();
      setAccountNotice("Wysłano nowy link weryfikacyjny na Twój adres e-mail.");
    } catch (err) {
      setAccountNotice(formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRefreshAuth = async () => {
    if (!auth.currentUser) return;
    setAuthBusy(true);
    try {
      await auth.currentUser.reload();
      const refreshed = auth.currentUser;
      setUser(refreshed ? ({ ...refreshed } as User) : null);
      if (refreshed?.emailVerified) {
        await hydrateUserFromCloud(refreshed);
      } else {
        setAccountNotice("Adres e-mail nadal oczekuje na kliknięcie linku weryfikacyjnego.");
      }
    } catch (err) {
      setAccountNotice(formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleUpdateProfile = async (displayName: string, photoUrl: string) => {
    const cleanName = displayName.trim().slice(0, 120) || "Użytkownik";
    setProfileName(cleanName);
    setProfilePhotoUrl(photoUrl);

    if (auth.currentUser) {
      await updateAuthProfileDetails({
        displayName: cleanName,
        photoURL: photoUrl || null,
      });
      setUser({ ...auth.currentUser } as User);
      if (canCloudSync && user) {
        await saveCloudUserProfileFields(user.uid, {
          displayName: cleanName,
          photoUrl,
        });
      }
    }
  };

  const handleChangeEmail = async (newEmail: string, currentPassword?: string) => {
    await requestAccountEmailChange(newEmail, currentPassword);
  };

  const handleSignOut = async () => {
    const confirmed = window.confirm(
      "Wylogować i usunąć z tej przeglądarki klucze API, token GitHub i rozmowy? Dane niezsynchronizowane z chmurą przepadną."
    );
    if (!confirmed) return;
    setAuthBusy(true);
    try {
      abortRef.current?.abort();
      await signOutFirebase();
      clearUserData();
      window.location.reload();
    } finally {
      setAuthBusy(false);
    }
  };

  return {
    handleGoogleSignIn,
    handleGithubSignIn,
    handleEmailSignIn,
    handleEmailRegister,
    handleResetPassword,
    handleResendVerification,
    handleRefreshAuth,
    handleUpdateProfile,
    handleChangeEmail,
    handleSignOut,
  };
}
