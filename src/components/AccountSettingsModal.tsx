import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { clearErrors, formatErrorReport, loadErrors } from "../utils/errorLog";
import { disablePassword, enablePassword, isPasswordProtected, validatePassphrase } from "../utils/lock";
import { addImportedThread, clearLocalData, parseThreadExport } from "../utils/dataTools";
import { loadThreads, saveThreads } from "../utils/storage";
import { makeId } from "../utils/chat";
import { createBackup, downloadBackup, parseBackup, restoreBackup } from "../utils/backup";
import type { User } from "firebase/auth";
import {
  Camera,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Mail,
  Moon,
  RefreshCw,
  Sun,
  Trash2,
  User as UserIcon,
  UserCog,
  X,
} from "lucide-react";
import type { ApiKeys } from "../types";
import {
  getSavedGitHubAccounts,
  getStoredGitHubToken,
  subscribeGitHubTokenChange,
  type SavedGitHubAccount,
} from "../services/githubService";

export type AccountSettingsSection = "account" | "keys";

interface AccountSettingsModalProps {
  open: boolean;
  initialSection?: AccountSettingsSection;
  initialKeys: ApiKeys;
  user: User | null;
  authReady: boolean;
  authBusy: boolean;
  accountNotice: string;
  profileName: string;
  profilePhotoUrl: string;
  theme: "dark" | "light";
  onChangeTheme: (theme: "dark" | "light") => void;
  onSignInGoogle: () => Promise<void>;
  onSignInGithub: (forceSwitch?: boolean) => Promise<void>;
  onSignInEmail: (email: string, password: string) => Promise<void>;
  onRegisterEmail: (email: string, password: string, displayName: string) => Promise<void>;
  onResetPassword: (email: string) => Promise<void>;
  onResendVerification: () => Promise<void>;
  onRefreshAuth: () => Promise<void>;
  onUpdateProfile: (displayName: string, photoUrl: string) => Promise<void>;
  onChangeEmail: (newEmail: string, currentPassword?: string) => Promise<void>;
  onSignOut: () => Promise<void>;
  onClose: () => void;
  onSaveKeys: (keys: ApiKeys) => void;
  onDetectOllama: () => Promise<void>;
  onOpenGithubManager?: () => void;
}

interface ProviderFieldConfig {
  key: keyof Omit<ApiKeys, "ollamaEnabled">;
  id: string;
  label: string;
  hint: string;
  placeholder: string;
  docsUrl: string;
  group: "primary" | "secondary";
}

const PROVIDER_FIELDS: ProviderFieldConfig[] = [
  {
    key: "openai",
    id: "keyOpenAI",
    label: "OpenAI",
    hint: "GPT-6.2 Sol, GPT-6 Luna",
    placeholder: "sk-proj-...",
    docsUrl: "https://platform.openai.com/api-keys",
    group: "primary",
  },
  {
    key: "anthropic",
    id: "keyAnthropic",
    label: "Anthropic",
    hint: "Claude Opus 5.5, Sonnet 5.5, Haiku 5.5",
    placeholder: "sk-ant-...",
    docsUrl: "https://console.anthropic.com/settings/keys",
    group: "primary",
  },
  {
    key: "gemini",
    id: "keyGemini",
    label: "Google Gemini",
    hint: "Gemini 4 Hydrogen, Neon, 3.5 Flash-Lite",
    placeholder: "AIza...",
    docsUrl: "https://aistudio.google.com/app/apikey",
    group: "primary",
  },
  {
    key: "groq",
    id: "keyGroq",
    label: "Groq",
    hint: "GPT-OSS 120B, Qwen 3.8 27B",
    placeholder: "gsk_...",
    docsUrl: "https://console.groq.com/keys",
    group: "secondary",
  },
  {
    key: "openrouter",
    id: "keyOpenRouter",
    label: "OpenRouter",
    hint: "Modele :free i płatne",
    placeholder: "sk-or-v1-...",
    docsUrl: "https://openrouter.ai/keys",
    group: "secondary",
  },
  {
    key: "nvidia",
    id: "keyNvidia",
    label: "NVIDIA NIM",
    hint: "DeepSeek V4.1 Flash",
    placeholder: "nvapi-...",
    docsUrl: "https://build.nvidia.com/settings/api-keys",
    group: "secondary",
  },
  {
    key: "mistral",
    id: "keyMistral",
    label: "Mistral AI",
    hint: "Mistral Large i Small",
    placeholder: "...",
    docsUrl: "https://console.mistral.ai/api-keys",
    group: "secondary",
  },
];

function getInitials(name: string, email?: string | null): string {
  const source = (name || email || "K").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

async function compressAvatarFile(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Wybierz plik graficzny (PNG, JPG, WebP lub GIF).");
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error("Zdjęcie profilowe nie może przekraczać 10 MB.");
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Nie udało się odczytać pliku."));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Nieprawidłowy obraz."));
    el.src = dataUrl;
  });

  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Brak wsparcia Canvas w przeglądarce.");

  const minSide = Math.min(img.width, img.height);
  const sx = (img.width - minSide) / 2;
  const sy = (img.height - minSide) / 2;
  ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

  let compressed = canvas.toDataURL("image/jpeg", 0.82);
  if (compressed.length > 22000) {
    compressed = canvas.toDataURL("image/jpeg", 0.62);
  }
  if (compressed.length > 23500) {
    throw new Error("Zdjęcie jest zbyt złożone po kompresji. Wybierz inny plik.");
  }
  return compressed;
}

function GoogleMark() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.22 1.18-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.04 21.17 7.19 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.03 14.04A7.2 7.2 0 0 1 4.65 12c0-.71.13-1.4.38-2.04V6.82H1.03A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.03 5.18l4-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.19 0 3.04 2.83 1.03 6.82l4 3.14c.98-2.94 3.73-5.21 6.97-5.21Z"
      />
    </svg>
  );
}

function GithubMark() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.55 0-.27-.01-1.18-.02-2.14-3.2.69-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a10.98 10.98 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.41-2.69 5.39-5.26 5.67.42.36.79 1.06.79 2.15 0 1.55-.01 2.8-.01 3.18 0 .31.21.67.8.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

export function AccountSettingsModal({
  open,
  initialSection = "account",
  initialKeys,
  user,
  authReady,
  authBusy,
  accountNotice,
  profileName,
  profilePhotoUrl,
  theme,
  onChangeTheme,
  onSignInGoogle,
  onSignInGithub,
  onSignInEmail,
  onRegisterEmail,
  onResetPassword,
  onResendVerification,
  onRefreshAuth,
  onUpdateProfile,
  onChangeEmail,
  onSignOut,
  onClose,
  onSaveKeys,
  onDetectOllama,
  onOpenGithubManager,
}: AccountSettingsModalProps) {
  const [section, setSection] = useState<AccountSettingsSection>(initialSection);
  const [backupSecrets, setBackupSecrets] = useState(false);
  const [backupNotice, setBackupNotice] = useState("");

  const handleExportBackup = () => {
    downloadBackup(createBackup(localStorage, backupSecrets));
    setBackupNotice(backupSecrets ? "Wyeksportowano razem z kluczami — przechowuj plik ostrożnie." : "Wyeksportowano bez kluczy API.");
  };

  const handleImportBackup = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const single = parseThreadExport(text);
      if (single) {
        saveThreads(addImportedThread(loadThreads(), single, makeId));
        window.location.reload();
        return;
      }
      const backup = parseBackup(text);
      const n = Object.keys(backup.data).length;
      if (!window.confirm(`Wczytać ${n} pozycji z kopii (${backup.exportedAt.slice(0, 10)})? Zastąpi to bieżące rozmowy i ustawienia, a strona się przeładuje.`)) return;
      restoreBackup(localStorage, backup);
      window.location.reload();
    } catch (err) {
      setBackupNotice(err instanceof Error ? err.message : "Nie udało się wczytać kopii.");
    }
  };

  const [locked, setLocked] = useState(() => isPasswordProtected());
  const [lockPass, setLockPass] = useState("");
  const [lockNotice, setLockNotice] = useState("");
  const [errorCount, setErrorCount] = useState(() => loadErrors().length);
  const [errorNotice, setErrorNotice] = useState("");
  const handleEnableLock = async () => {
    const problem = validatePassphrase(lockPass);
    if (problem) { setLockNotice(problem); return; }
    try {
      await enablePassword(lockPass);
      setLocked(true);
      setLockPass("");
      setLockNotice("Włączono. Po odświeżeniu strony poprosimy o hasło. Zapomnianego hasła nie da się odzyskać.");
    } catch (err) {
      setLockNotice(err instanceof Error ? err.message : "Nie udało się włączyć ochrony.");
    }
  };
  const handleDisableLock = () => {
    if (!window.confirm("Wyłączyć ochronę hasłem? Klucz szyfrowania wróci do jawnego zapisu w tej przeglądarce.")) return;
    disablePassword();
    setLocked(false);
    setLockNotice("Wyłączono ochronę hasłem.");
  };
  const handleCopyErrors = async () => {
    try {
      await navigator.clipboard.writeText(formatErrorReport(loadErrors(), navigator.userAgent));
      setErrorNotice("Skopiowano raport (bez kluczy API).");
    } catch {
      setErrorNotice("Nie udało się skopiować — pozwól na dostęp do schowka.");
    }
  };

  const [keyGroupTab, setKeyGroupTab] = useState<"primary" | "secondary">("primary");
  const [draft, setDraft] = useState<ApiKeys>(initialKeys);
  const [ollamaStatus, setOllamaStatus] = useState("");
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});

  // Email auth form state
  const [emailAuthMode, setEmailAuthMode] = useState<"login" | "register">("login");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authNick, setAuthNick] = useState("");
  const [authFormStatus, setAuthFormStatus] = useState("");

  // Profile editor state
  const [nickDraft, setNickDraft] = useState(profileName);
  const [photoDraft, setPhotoDraft] = useState(profilePhotoUrl);
  const [photoUrlInput, setPhotoUrlInput] = useState("");
  const [showPhotoUrlBox, setShowPhotoUrlBox] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileStatus, setProfileStatus] = useState("");
  const avatarFileInputRef = useRef<HTMLInputElement | null>(null);

  // Email change state
  const [newEmailDraft, setNewEmailDraft] = useState("");
  const [currentPasswordDraft, setCurrentPasswordDraft] = useState("");
  const [needsPasswordReauth, setNeedsPasswordReauth] = useState(false);
  const [emailChanging, setEmailChanging] = useState(false);
  const [emailChangeStatus, setEmailChangeStatus] = useState("");
  const [githubToken, setGithubToken] = useState<string>(() => getStoredGitHubToken());
  const [savedGithubAccounts, setSavedGithubAccounts] = useState<SavedGitHubAccount[]>(() =>
    getSavedGitHubAccounts()
  );

  useEffect(() => {
    return subscribeGitHubTokenChange(() => {
      setGithubToken(getStoredGitHubToken());
      setSavedGithubAccounts(getSavedGitHubAccounts());
    });
  }, []);

  useEffect(() => {
    if (open) {
      setDraft(initialKeys);
      setSection(initialSection);
      setKeyGroupTab("primary");
      setOllamaStatus("");
      setRevealed({});
      setNickDraft(profileName);
      setPhotoDraft(profilePhotoUrl);
      setPhotoUrlInput("");
      setShowPhotoUrlBox(false);
      setProfileStatus("");
      setAuthFormStatus("");
      setNewEmailDraft("");
      setCurrentPasswordDraft("");
      setNeedsPasswordReauth(false);
      setEmailChangeStatus("");
      setGithubToken(getStoredGitHubToken());
      setSavedGithubAccounts(getSavedGitHubAccounts());
    }
  }, [open, initialKeys, initialSection, profileName, profilePhotoUrl]);

  const hasUnsavedKeyChanges = useMemo(
    () =>
      draft.openai.trim() !== initialKeys.openai.trim() ||
      draft.anthropic.trim() !== initialKeys.anthropic.trim() ||
      draft.gemini.trim() !== initialKeys.gemini.trim() ||
      draft.groq.trim() !== initialKeys.groq.trim() ||
      draft.openrouter.trim() !== initialKeys.openrouter.trim() ||
      draft.nvidia.trim() !== initialKeys.nvidia.trim() ||
      draft.mistral.trim() !== initialKeys.mistral.trim() ||
      draft.ollamaEnabled !== initialKeys.ollamaEnabled,
    [draft, initialKeys]
  );

  if (!open) return null;

  const hasPasswordProvider = Boolean(
    user?.providerData?.some((p) => p.providerId === "password")
  );
  const hasGithubProvider = Boolean(
    user?.providerData?.some((p) => p.providerId === "github.com")
  );
  const activeGithubAccount = savedGithubAccounts.find((a) => a.token === githubToken);

  const handleDetectOllama = async () => {
    setOllamaStatus("Sprawdzanie localhost:11434...");
    try {
      await onDetectOllama();
      setDraft((d) => ({ ...d, ollamaEnabled: true }));
      setOllamaStatus("Wykryto modele Ollama.");
    } catch (err) {
      setOllamaStatus(err instanceof Error ? err.message : "Brak połączenia z Ollamą");
    }
  };

  const toggleReveal = (key: string) => {
    setRevealed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const configuredProviders = PROVIDER_FIELDS.filter((f) => draft[f.key].trim().length > 4);
  const configuredCount = configuredProviders.length + (draft.ollamaEnabled ? 1 : 0);

  const commitKeys = () => {
    onSaveKeys({
      openai: draft.openai.trim(),
      anthropic: draft.anthropic.trim(),
      gemini: draft.gemini.trim(),
      groq: draft.groq.trim(),
      openrouter: draft.openrouter.trim(),
      nvidia: draft.nvidia.trim(),
      mistral: draft.mistral.trim(),
      ollamaEnabled: draft.ollamaEnabled,
    });
  };

  const handleEmailAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthFormStatus("");
    if (!authEmail.trim() || !authPassword) {
      setAuthFormStatus("Podaj adres e-mail oraz hasło.");
      return;
    }
    try {
      if (emailAuthMode === "register") {
        await onRegisterEmail(authEmail, authPassword, authNick);
      } else {
        await onSignInEmail(authEmail, authPassword);
      }
      setAuthPassword("");
    } catch (err) {
      setAuthFormStatus(err instanceof Error ? err.message : "Nie udało się zalogować.");
    }
  };

  const handlePasswordResetClick = async () => {
    setAuthFormStatus("");
    if (!authEmail.trim()) {
      setAuthFormStatus("Wpisz adres e-mail powyżej, aby zresetować hasło.");
      return;
    }
    try {
      await onResetPassword(authEmail);
      setAuthFormStatus("Wysłano link do resetowania hasła na podany adres e-mail.");
    } catch (err) {
      setAuthFormStatus(
        err instanceof Error ? err.message : "Nie udało się wysłać linku resetującego."
      );
    }
  };

  const handleAvatarFileSelected = async (file: File) => {
    setProfileStatus("");
    try {
      const compressed = await compressAvatarFile(file);
      setPhotoDraft(compressed);
      setProfileStatus("Zdjęcie przygotowane — kliknij „Zapisz profil”, aby zapisać.");
    } catch (err) {
      setProfileStatus(
        err instanceof Error ? err.message : "Nie udało się przetworzyć zdjęcia."
      );
    }
  };

  const handleApplyPhotoUrl = () => {
    const clean = photoUrlInput.trim();
    if (!clean) return;
    if (!/^https?:\/\//i.test(clean)) {
      setProfileStatus("Adres zdjęcia musi zaczynać się od http:// lub https://.");
      return;
    }
    setPhotoDraft(clean);
    setPhotoUrlInput("");
    setShowPhotoUrlBox(false);
    setProfileStatus("Podgląd zaktualizowany — kliknij „Zapisz profil”, aby zapisać.");
  };

  const handleSaveProfile = async () => {
    const cleanNick = nickDraft.trim().slice(0, 120);
    if (!cleanNick) {
      setProfileStatus("Nick nie może być pusty.");
      return;
    }
    setProfileSaving(true);
    setProfileStatus("");
    try {
      await onUpdateProfile(cleanNick, photoDraft);
      setProfileStatus("Zapisano zmiany profilu.");
    } catch (err) {
      setProfileStatus(
        err instanceof Error ? err.message : "Nie udało się zapisać profilu."
      );
    } finally {
      setProfileSaving(false);
    }
  };

  const handleSubmitEmailChange = async (e: FormEvent) => {
    e.preventDefault();
    setEmailChangeStatus("");
    const targetEmail = newEmailDraft.trim();
    if (!targetEmail) {
      setEmailChangeStatus("Wpisz nowy adres e-mail.");
      return;
    }
    if (user?.email && targetEmail.toLowerCase() === user.email.toLowerCase()) {
      setEmailChangeStatus("Nowy adres e-mail jest taki sam jak obecny.");
      return;
    }
    setEmailChanging(true);
    try {
      await onChangeEmail(targetEmail, currentPasswordDraft || undefined);
      setNeedsPasswordReauth(false);
      setCurrentPasswordDraft("");
      setNewEmailDraft("");
      setEmailChangeStatus(
        "Wysłano link potwierdzający na nowy adres e-mail. Kliknij go, aby dokończyć zmianę."
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Nie udało się zmienić adresu e-mail.";
      if (msg === "REAUTH_PASSWORD_REQUIRED") {
        setNeedsPasswordReauth(true);
        setEmailChangeStatus("Podaj obecne hasło, aby potwierdzić zmianę adresu e-mail.");
      } else {
        setEmailChangeStatus(msg);
      }
    } finally {
      setEmailChanging(false);
    }
  };

  const renderField = (item: ProviderFieldConfig) => {
    const isVisible = Boolean(revealed[item.key]);
    const val = draft[item.key];
    const hasKey = val.trim().length > 4;

    return (
      <div className="field" key={item.id}>
        <label htmlFor={item.id}>
          <span className="field-label-main">
            <strong>{item.label}</strong>
            <span className="field-hint">{item.hint}</span>
            {hasKey && (
              <span className="field-configured">
                <Check size={12} /> Aktywny
              </span>
            )}
          </span>
          <a href={item.docsUrl} target="_blank" rel="noreferrer">
            Pobierz klucz ↗
          </a>
        </label>
        <div className="field-input-wrap">
          <input
            id={item.id}
            type={isVisible ? "text" : "password"}
            placeholder={item.placeholder}
            value={val}
            autoComplete="off"
            onChange={(e) => setDraft({ ...draft, [item.key]: e.target.value })}
          />
          <button
            type="button"
            className="field-eye-btn"
            onClick={() => toggleReveal(item.key)}
            aria-label={isVisible ? "Ukryj klucz" : "Pokaż klucz"}
          >
            {isVisible ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
      </div>
    );
  };

  const displayPreviewName = nickDraft.trim() || profileName || user?.displayName || "Użytkownik";
  const avatarInitials = getInitials(displayPreviewName, user?.email);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-settings-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head-row">
          <div className="modal-title-group">
            <UserCog size={18} />
            <h2 id="account-settings-title">Ustawienia konta</h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Zamknij ustawienia konta"
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-tabs" role="tablist" aria-label="Sekcje ustawień konta">
          <button
            type="button"
            role="tab"
            aria-selected={section === "account"}
            className={`modal-tab-btn ${section === "account" ? "is-active" : ""}`}
            onClick={() => setSection("account")}
          >
            <UserIcon size={13} />
            <span>Konto i wygląd</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === "keys"}
            className={`modal-tab-btn ${section === "keys" ? "is-active" : ""}`}
            onClick={() => setSection("keys")}
          >
            <KeyRound size={13} />
            <span>Klucze API ({configuredCount})</span>
          </button>
        </div>

        {section === "account" ? (
          <div className="settings-account-panel">
            <div className="settings-section">
              <div className="settings-section-head">
                <strong>Konto i synchronizacja</strong>
              </div>

              {user ? (
                <>
                  <div className="settings-profile-row">
                    <div className="settings-avatar">
                      {photoDraft ? (
                        <img
                          src={photoDraft}
                          alt={displayPreviewName}
                          className="settings-avatar-img"
                        />
                      ) : (
                        avatarInitials
                      )}
                    </div>
                    <div className="settings-profile-meta">
                      <div className="settings-profile-name">{displayPreviewName}</div>
                      {user.email && <div className="settings-profile-email">{user.email}</div>}
                      <div className="settings-profile-sync">
                        {accountNotice ||
                          "Klucze API, profil, rozmowy i grupy zapisują się na koncie."}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      {hasGithubProvider && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void onSignInGithub(true)}
                          disabled={authBusy}
                          title="Zaloguj na inne konto GitHub"
                        >
                          <RefreshCw size={13} />
                          <span>Zmień konto</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void onSignOut()}
                        disabled={authBusy}
                      >
                        <LogOut size={13} />
                        <span>{authBusy ? "Wylogowywanie..." : "Wyloguj"}</span>
                      </button>
                    </div>
                  </div>

                  {!user.emailVerified && (
                    <div className="settings-verify-box">
                      <p>
                        Adres e-mail nie jest jeszcze zweryfikowany. Potwierdź link w wiadomości
                        e-mail, aby odblokować zapis w chmurze.
                      </p>
                      <div className="settings-verify-actions">
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void onResendVerification()}
                          disabled={authBusy}
                        >
                          <Mail size={12} />
                          <span>Wyślij link ponownie</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => void onRefreshAuth()}
                          disabled={authBusy}
                        >
                          <RefreshCw size={12} />
                          <span>Sprawdź weryfikację</span>
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="settings-guest-box">
                  <p className="settings-guest-text">
                    Zaloguj się przez Google, GitHub lub e-mail, aby synchronizować profil, klucze
                    API oraz historię rozmów między urządzeniami.
                  </p>

                  <div className="auth-oauth-row">
                    <button
                      type="button"
                      className="btn auth-provider-btn"
                      onClick={() => void onSignInGoogle()}
                      disabled={!authReady || authBusy}
                    >
                      <GoogleMark />
                      <span>Google</span>
                    </button>
                    <button
                      type="button"
                      className="btn auth-provider-btn"
                      onClick={() => void onSignInGithub()}
                      disabled={!authReady || authBusy}
                    >
                      <GithubMark />
                      <span>GitHub</span>
                    </button>
                  </div>

                  <div className="auth-divider">
                    <span>lub przez e-mail</span>
                  </div>

                  <form className="auth-email-form" onSubmit={(e) => void handleEmailAuthSubmit(e)}>
                    <div className="segmented-control auth-mode-switch" role="tablist">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={emailAuthMode === "login"}
                        className={emailAuthMode === "login" ? "active" : ""}
                        onClick={() => {
                          setEmailAuthMode("login");
                          setAuthFormStatus("");
                        }}
                      >
                        Logowanie
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={emailAuthMode === "register"}
                        className={emailAuthMode === "register" ? "active" : ""}
                        onClick={() => {
                          setEmailAuthMode("register");
                          setAuthFormStatus("");
                        }}
                      >
                        Rejestracja
                      </button>
                    </div>

                    {emailAuthMode === "register" && (
                      <input
                        type="text"
                        className="settings-input"
                        value={authNick}
                        onChange={(e) => setAuthNick(e.target.value)}
                        placeholder="Twój nick (opcjonalnie)"
                        aria-label="Nick"
                      />
                    )}
                    <input
                      type="email"
                      className="settings-input"
                      value={authEmail}
                      onChange={(e) => setAuthEmail(e.target.value)}
                      placeholder="Adres e-mail"
                      autoComplete="email"
                      aria-label="Adres e-mail"
                    />
                    <input
                      type="password"
                      className="settings-input"
                      value={authPassword}
                      onChange={(e) => setAuthPassword(e.target.value)}
                      placeholder={
                        emailAuthMode === "register" ? "Hasło (min. 6 znaków)" : "Hasło"
                      }
                      autoComplete={
                        emailAuthMode === "register" ? "new-password" : "current-password"
                      }
                      aria-label="Hasło"
                    />

                    {(authFormStatus || accountNotice) && (
                      <div className="settings-notice">{authFormStatus || accountNotice}</div>
                    )}

                    <div className="auth-form-actions">
                      {emailAuthMode === "login" && (
                        <button
                          type="button"
                          className="text-link-btn"
                          onClick={() => void handlePasswordResetClick()}
                          disabled={!authReady || authBusy}
                        >
                          Przypomnij hasło
                        </button>
                      )}
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={!authReady || authBusy}
                      >
                        <Mail size={13} />
                        <span>
                          {authBusy
                            ? "Przetwarzanie..."
                            : emailAuthMode === "register"
                              ? "Załóż konto"
                              : "Zaloguj e-mailem"}
                        </span>
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </div>

            {/* Profil: zdjęcie i nick */}
            <div className="settings-section">
              <div className="settings-section-head">
                <strong>Profil (zdjęcie i nick)</strong>
              </div>

              <div className="profile-editor">
                <div className="profile-avatar-controls">
                  <div className="settings-avatar settings-avatar-lg">
                    {photoDraft ? (
                      <img
                        src={photoDraft}
                        alt={displayPreviewName}
                        className="settings-avatar-img"
                      />
                    ) : (
                      avatarInitials
                    )}
                  </div>
                  <div className="profile-avatar-btns">
                    <input
                      ref={avatarFileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          void handleAvatarFileSelected(file);
                          e.target.value = "";
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => avatarFileInputRef.current?.click()}
                    >
                      <Camera size={13} />
                      <span>Wgraj zdjęcie</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setShowPhotoUrlBox((v) => !v)}
                    >
                      <span>Link URL</span>
                    </button>
                    {photoDraft && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setPhotoDraft("");
                          setProfileStatus(
                            "Usunięto zdjęcie — kliknij „Zapisz profil”, aby zatwierdzić."
                          );
                        }}
                        aria-label="Usuń zdjęcie profilowe"
                      >
                        <Trash2 size={12} />
                        <span>Usuń</span>
                      </button>
                    )}
                  </div>
                </div>

                {showPhotoUrlBox && (
                  <div className="profile-url-row">
                    <input
                      type="url"
                      className="settings-input"
                      value={photoUrlInput}
                      onChange={(e) => setPhotoUrlInput(e.target.value)}
                      placeholder="https://example.com/avatar.jpg"
                      aria-label="Adres URL zdjęcia profilowego"
                    />
                    <button type="button" className="btn btn-sm" onClick={handleApplyPhotoUrl}>
                      Użyj
                    </button>
                  </div>
                )}

                <div className="profile-nick-row">
                  <input
                    type="text"
                    className="settings-input"
                    value={nickDraft}
                    maxLength={120}
                    onChange={(e) => setNickDraft(e.target.value)}
                    placeholder="Twój nick..."
                    aria-label="Nick"
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => void handleSaveProfile()}
                    disabled={profileSaving || !nickDraft.trim()}
                  >
                    {profileSaving ? "Zapisywanie..." : "Zapisz profil"}
                  </button>
                </div>

                {profileStatus && <div className="settings-inline-status">{profileStatus}</div>}
              </div>
            </div>

            {/* Zmiana adresu e-mail (dla zalogowanych) */}
            {user && (
              <div className="settings-section">
                <div className="settings-section-head">
                  <strong>Zmiana adresu e-mail</strong>
                </div>
                <form
                  className="email-change-form"
                  onSubmit={(e) => void handleSubmitEmailChange(e)}
                >
                  <input
                    type="email"
                    className="settings-input"
                    value={newEmailDraft}
                    onChange={(e) => setNewEmailDraft(e.target.value)}
                    placeholder={
                      user.email ? `Obecny: ${user.email}` : "Wpisz nowy adres e-mail"
                    }
                    aria-label="Nowy adres e-mail"
                  />
                  {(hasPasswordProvider || needsPasswordReauth) && (
                    <input
                      type="password"
                      className="settings-input"
                      value={currentPasswordDraft}
                      onChange={(e) => setCurrentPasswordDraft(e.target.value)}
                      placeholder={
                        needsPasswordReauth
                          ? "Wymagane obecne hasło do potwierdzenia"
                          : "Obecne hasło (jeśli wymagane)"
                      }
                      autoComplete="current-password"
                      aria-label="Obecne hasło"
                    />
                  )}
                  <div className="email-change-foot">
                    <span className="settings-row-sub">
                      Wyślemy link potwierdzający na nowy adres.
                    </span>
                    <button
                      type="submit"
                      className="btn btn-sm"
                      disabled={emailChanging || !newEmailDraft.trim()}
                    >
                      <Mail size={12} />
                      <span>{emailChanging ? "Wysyłanie..." : "Zmień e-mail"}</span>
                    </button>
                  </div>
                  {emailChangeStatus && (
                    <div className="settings-inline-status">{emailChangeStatus}</div>
                  )}
                </form>
              </div>
            )}

            {/* Motyw aplikacji */}
            <div className="settings-section">
              <div className="settings-row-between">
                <div>
                  <strong>Motyw aplikacji</strong>
                  <div className="settings-row-sub">
                    Wybierz ciemny lub jasny wygląd interfejsu.
                  </div>
                </div>
                <div className="segmented-control" role="group" aria-label="Motyw aplikacji">
                  <button
                    type="button"
                    className={theme === "dark" ? "active" : ""}
                    onClick={() => onChangeTheme("dark")}
                  >
                    <Moon size={12} />
                    <span>Ciemny</span>
                  </button>
                  <button
                    type="button"
                    className={theme === "light" ? "active" : ""}
                    onClick={() => onChangeTheme("light")}
                  >
                    <Sun size={12} />
                    <span>Jasny</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="settings-section">
              <div className="settings-row-between">
                <div>
                  <strong>Kopia zapasowa</strong>
                  <div className="settings-row-sub">
                    Zapisz rozmowy i ustawienia do pliku albo wczytaj je z pliku. Klucze API i token GitHub są pomijane, chyba że zaznaczysz opcję.
                  </div>
                  <label className="settings-row-sub" style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 6 }}>
                    <input type="checkbox" checked={backupSecrets} onChange={(e) => setBackupSecrets(e.target.checked)} />
                    <span>Dołącz klucze API i token (plik będzie wrażliwy)</span>
                  </label>
                  {backupNotice && <div className="settings-row-sub" role="status">{backupNotice}</div>}
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="btn btn-sm" onClick={handleExportBackup}>
                    <span>Eksportuj</span>
                  </button>
                  <label className="btn btn-sm" style={{ cursor: "pointer" }} title="Pełna kopia albo pojedyncza rozmowa wyeksportowana jako JSON">
                    <span>Importuj</span>
                    <input type="file" accept="application/json,.json" hidden onChange={handleImportBackup} />
                  </label>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ color: "var(--danger)" }}
                    onClick={() => {
                      if (!window.confirm("Usunąć rozmowy, projekty, pamięć i ustawienia z tego urządzenia? Klucze API i token GitHub zostaną zachowane. Tego nie można cofnąć (zrób wcześniej kopię).")) return;
                      clearLocalData(localStorage, false);
                      window.location.reload();
                    }}
                  >
                    <span>Wyczyść</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="settings-section">
              <strong>Ochrona hasłem</strong>
              <div className="settings-row-sub">
                {locked
                  ? "Dane lokalne (klucze API, rozmowy) są zaszyfrowane kluczem z Twojego hasła — po odświeżeniu strony trzeba je podać."
                  : "Opcjonalnie zablokuj dane w tej przeglądarce hasłem. Bez niego klucz szyfrowania leży obok danych i chroni głównie przed przypadkowym podejrzeniem."}
              </div>
              {locked ? (
                <div style={{ marginTop: 8 }}>
                  <button type="button" className="btn btn-sm" onClick={handleDisableLock}><span>Wyłącz ochronę hasłem</span></button>
                </div>
              ) : (
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <input
                    type="password"
                    className="input"
                    autoComplete="new-password"
                    placeholder="Nowe hasło (min. 8 znaków)"
                    aria-label="Nowe hasło"
                    value={lockPass}
                    onChange={(e) => setLockPass(e.target.value)}
                  />
                  <button type="button" className="btn btn-sm" disabled={!lockPass} onClick={() => void handleEnableLock()}><span>Włącz</span></button>
                </div>
              )}
              {lockNotice && <div className="settings-row-sub" role="status">{lockNotice}</div>}
            </div>

            <div className="settings-section">
              <div className="settings-row-between">
                <div>
                  <strong>Raport błędów</strong>
                  <div className="settings-row-sub">
                    Aplikacja zapisuje lokalnie ostatnie błędy (nic nie jest wysyłane). Skopiuj je, gdy zgłaszasz problem. {errorCount > 0 ? `Zapisane: ${errorCount}.` : "Brak błędów."}
                  </div>
                  {errorNotice && <div className="settings-row-sub" role="status">{errorNotice}</div>}
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="btn btn-sm" onClick={() => void handleCopyErrors()}><span>Kopiuj</span></button>
                  <button type="button" className="btn btn-sm" disabled={errorCount === 0} onClick={() => { clearErrors(); setErrorCount(0); setErrorNotice(""); }}><span>Wyczyść</span></button>
                </div>
              </div>
            </div>

            <div className="settings-section">
              <div className="settings-row-between">
                <div>
                  <strong>Skonfigurowane klucze API</strong>
                  <div className="settings-row-sub">
                    {configuredCount > 0
                      ? `Aktywni dostawcy: ${[
                          ...configuredProviders.map((p) => p.label),
                          ...(draft.ollamaEnabled ? ["Ollama"] : []),
                        ].join(", ")}`
                      : "Nie dodano jeszcze żadnego klucza API."}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setSection("keys")}
                >
                  <KeyRound size={13} />
                  <span>Wpisz klucze API</span>
                </button>
              </div>
            </div>

            {onOpenGithubManager && (
              <div className="settings-section">
                <div className="settings-row-between">
                  <div>
                    <strong>Repozytoria GitHub</strong>
                    <div className="settings-row-sub">
                      {githubToken
                        ? activeGithubAccount
                          ? `Aktywne konto: @${activeGithubAccount.login}${
                              savedGithubAccounts.length > 1
                                ? ` (zapisanych kont: ${savedGithubAccounts.length})`
                                : ""
                            }`
                          : "Konto GitHub połączone do pracy z repozytoriami."
                        : "Brak połączonego konta do commitów i PR-ów."}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      onClose();
                      onOpenGithubManager();
                    }}
                  >
                    <GithubMark />
                    <span>{githubToken ? "Zmień konto GitHub" : "Połącz GitHub"}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
            <p className="modal-desc">
              {user
                ? "Klucze API zapisują się na Twoim koncie (Firebase) oraz lokalnie w przeglądarce."
                : "Klucze API zapisywane są lokalnie w przeglądarce. Zaloguj się w zakładce Konto, aby zapamiętać je w chmurze."}
            </p>

            <div className="sub-tabs-row" role="tablist" aria-label="Grupy dostawców API">
              <button
                type="button"
                role="tab"
                aria-selected={keyGroupTab === "primary"}
                className={`sub-tab-btn ${keyGroupTab === "primary" ? "is-active" : ""}`}
                onClick={() => setKeyGroupTab("primary")}
              >
                GPT, Claude i Gemini
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={keyGroupTab === "secondary"}
                className={`sub-tab-btn ${keyGroupTab === "secondary" ? "is-active" : ""}`}
                onClick={() => setKeyGroupTab("secondary")}
              >
                Pozostałe i Ollama
              </button>
            </div>

            <div className="modal-tab-panel">
              {keyGroupTab === "primary" ? (
                PROVIDER_FIELDS.filter((f) => f.group === "primary").map(renderField)
              ) : (
                <>
                  {PROVIDER_FIELDS.filter((f) => f.group === "secondary").map(renderField)}
                  <div className="ollama-box">
                    <label className="ollama-check">
                      <input
                        type="checkbox"
                        checked={draft.ollamaEnabled}
                        onChange={(e) => setDraft({ ...draft, ollamaEnabled: e.target.checked })}
                      />
                      <span>Lokalna Ollama (localhost:11434)</span>
                    </label>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void handleDetectOllama()}
                    >
                      Wykryj modele
                    </button>
                    <div className="ollama-note">
                      W wersji chmurowej uruchom Ollamę ze zmienną <code>OLLAMA_ORIGINS=*</code>.
                    </div>
                    {ollamaStatus && <div className="ollama-status">{ollamaStatus}</div>}
                  </div>
                </>
              )}
            </div>
          </>
        )}

        <div className="modal-footer-row">
          <span className="modal-summary font-mono tabular-nums">
            Aktywnych dostawców: {configuredCount}
          </span>
          <div className="modal-actions">
            {section === "account" && !hasUnsavedKeyChanges ? (
              <button type="button" className="btn btn-primary" onClick={onClose}>
                Gotowe
              </button>
            ) : (
              <>
                <button type="button" className="btn" onClick={onClose}>
                  Anuluj
                </button>
                <button type="button" className="btn btn-primary" onClick={commitKeys}>
                  Zapisz klucze
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
