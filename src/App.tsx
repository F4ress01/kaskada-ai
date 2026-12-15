import { lazy, Suspense, useMemo, useRef, useState } from "react";
import { Check, Info, AlertTriangle, X } from "lucide-react";
import { RepoFileContext } from "./components/RepoFileContext";
import { ArtifactsPanel } from "./components/ArtifactsPanel";
import { useAppController } from "./hooks/useAppController";
import { Sidebar } from "./components/chat/Sidebar";
import { TopBar } from "./components/chat/TopBar";
import { ChatStage } from "./components/chat/ChatStage";
import { HomePage } from "./components/HomePage";
import { Shell } from "./ui3/Shell";
import { saveActiveGithubRepo } from "./utils/storage";
import { useUiVersion } from "./utils/uiVersion";

const AccountSettingsModal = lazy(() =>
  import("./components/AccountSettingsModal").then((m) => ({ default: m.AccountSettingsModal }))
);
const GitHubManagerModal = lazy(() =>
  import("./components/GitHubManagerModal").then((m) => ({ default: m.GitHubManagerModal }))
);

export function App() {
  const app = useAppController();
  const ui = useUiVersion();
  const {
    viewMode,
    setViewMode,
    toast,
    dismissToast,
    setAttachmentNotice,
    theme,
    setTheme,
    sidebarOpen,
    setSidebarOpen,
    accountSettingsOpen,
    setAccountSettingsOpen,
    githubModalOpen,
    setGithubModalOpen,
    selectedGithubRepo,
    setSelectedGithubRepo,
    accountSettingsSection,
    keys,
    activeArtifact,
    setActiveArtifact,
    setPrompt,
    user,
    authReady,
    authBusy,
    accountNotice,
    profileName,
    profilePhotoUrl,
    textareaRef,
    scheduleCloudPrefSync,
    handleSaveKeys,
    handleDetectOllama,
    addRepoFileAttachment,
    refreshRepoTree,
    sendRepoFileToAi,
    githubAutoApprove,
    setGithubAutoApprove,
    githubActionStates,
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
  } = app;

  const [resizingArtifact, setResizingArtifact] = useState(false);

  const repoFileContextValue = useMemo(
    () => ({
      addRepoFileAttachment,
      refreshRepoTree,
      sendRepoFileToAi,
      githubAutoApprove,
      setGithubAutoApprove,
      githubActionStates,
    }),
    [
      addRepoFileAttachment,
      refreshRepoTree,
      sendRepoFileToAi,
      githubAutoApprove,
      setGithubAutoApprove,
      githubActionStates,
    ]
  );

  // Okna ładują się przy pierwszym otwarciu i zostają, żeby nie gubić ich stanu.
  const accountUsed = useRef(false);
  const githubUsed = useRef(false);
  accountUsed.current ||= accountSettingsOpen;
  githubUsed.current ||= githubModalOpen;

  return (
    <RepoFileContext.Provider value={repoFileContextValue}>
      {ui === "new" ? (
        <Shell app={app} />
      ) : viewMode === "home" ? (
        <HomePage app={app} />
      ) : (
        <div
          className={[
            "studio-shell",
            sidebarOpen ? "sidebar-open" : "sidebar-closed",
            activeArtifact ? "has-artifact" : "",
            resizingArtifact ? "is-resizing" : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {sidebarOpen && (
            <div
              className="sidebar-backdrop"
              onClick={() => setSidebarOpen(false)}
              aria-hidden="true"
            />
          )}

          {/* Lewa nawigacja */}
          <Sidebar app={app} />

          {/* Obszar roboczy */}
          <main className="workspace">
            <TopBar app={app} />
            <ChatStage app={app} />
          </main>

          {/* Panel podglądu kodu */}
          <ArtifactsPanel
            artifact={activeArtifact}
            theme={theme}
            onResizingChange={setResizingArtifact}
            onClose={() => setActiveArtifact(null)}
          />
        </div>
      )}

      {toast && (
        <div className="toast-container" role="status" aria-live="polite">
          <div className={`toast-card is-${toast.tone}`}>
            <span className="toast-icon">
              {toast.tone === "success" ? (
                <Check size={14} />
              ) : toast.tone === "warn" ? (
                <AlertTriangle size={14} />
              ) : (
                <Info size={14} />
              )}
            </span>
            <span className="toast-msg">{toast.message}</span>
            <button
              type="button"
              className="toast-close"
              onClick={dismissToast}
              aria-label="Zamknij powiadomienie"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}

      {accountUsed.current && (
        <Suspense fallback={null}>
          <AccountSettingsModal
            open={accountSettingsOpen}
            initialSection={accountSettingsSection}
            initialKeys={keys}
            user={user}
            authReady={authReady}
            authBusy={authBusy}
            accountNotice={accountNotice}
            profileName={profileName}
            profilePhotoUrl={profilePhotoUrl}
            theme={theme}
            onChangeTheme={(nextTheme) => {
              setTheme(nextTheme);
              scheduleCloudPrefSync({ theme: nextTheme });
            }}
            onSignInGoogle={handleGoogleSignIn}
            onSignInGithub={handleGithubSignIn}
            onSignInEmail={handleEmailSignIn}
            onRegisterEmail={handleEmailRegister}
            onResetPassword={handleResetPassword}
            onResendVerification={handleResendVerification}
            onRefreshAuth={handleRefreshAuth}
            onUpdateProfile={handleUpdateProfile}
            onChangeEmail={handleChangeEmail}
            onSignOut={handleSignOut}
            onClose={() => setAccountSettingsOpen(false)}
            onSaveKeys={handleSaveKeys}
            onDetectOllama={handleDetectOllama}
            onOpenGithubManager={() => setGithubModalOpen(true)}
          />
        </Suspense>
      )}

      {githubUsed.current && (
        <Suspense fallback={null}>
          <GitHubManagerModal
            isOpen={githubModalOpen}
            onClose={() => setGithubModalOpen(false)}
            activeRepo={selectedGithubRepo}
            onSelectActiveRepo={(repo) => {
              setSelectedGithubRepo(repo);
              saveActiveGithubRepo(repo);
            }}
            onSendFileToChat={(repo, filePath, fileContent) => {
              setSelectedGithubRepo(repo);
              saveActiveGithubRepo(repo);
              setViewMode("chat");
              setPrompt((prev) =>
                prev
                  ? `${prev}\n\nEdytuj plik \`${filePath}\` w repozytorium ${repo}: `
                  : `Edytuj plik \`${filePath}\` w repozytorium ${repo}: `
              );
              if (fileContent) {
                const problem = addRepoFileAttachment(filePath, fileContent);
                if (problem) setAttachmentNotice(problem);
              }
              setGithubModalOpen(false);
              setTimeout(() => textareaRef.current?.focus(), 40);
            }}
            onOpenArtifact={(art) => {
              setViewMode("chat");
              setActiveArtifact(art);
            }}
            onRefreshRepoTree={refreshRepoTree}
            githubAutoApprove={githubAutoApprove}
            onToggleGithubAutoApprove={setGithubAutoApprove}
          />
        </Suspense>
      )}
    </RepoFileContext.Provider>
  );
}

export default App;
