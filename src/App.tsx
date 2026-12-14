import { lazy,Suspense,useRef } from "react";
import { RepoFileContext } from "./components/RepoFileContext";
import { ArtifactsPanel } from "./components/ArtifactsPanel";
import { useAppController } from "./hooks/useAppController";
import { Sidebar } from "./components/chat/Sidebar";
import { TopBar } from "./components/chat/TopBar";
import { ChatStage } from "./components/chat/ChatStage";

const AccountSettingsModal = lazy(() =>
  import("./components/AccountSettingsModal").then((m) => ({ default: m.AccountSettingsModal }))
);
const GitHubManagerModal = lazy(() =>
  import("./components/GitHubManagerModal").then((m) => ({ default: m.GitHubManagerModal }))
);

export function App() {
  const app = useAppController();
  const { setAttachmentNotice, theme, setTheme, sidebarOpen, setSidebarOpen, accountSettingsOpen, setAccountSettingsOpen, githubModalOpen, setGithubModalOpen, selectedGithubRepo, setSelectedGithubRepo, accountSettingsSection, keys, activeArtifact, setActiveArtifact, setPrompt, user, authReady, authBusy, accountNotice, profileName, profilePhotoUrl, textareaRef, scheduleCloudPrefSync, handleSaveKeys, handleDetectOllama, addRepoFileAttachment, handleGoogleSignIn, handleGithubSignIn, handleEmailSignIn, handleEmailRegister, handleResetPassword, handleResendVerification, handleRefreshAuth, handleUpdateProfile, handleChangeEmail, handleSignOut } = app;

  // Okna ładują się przy pierwszym otwarciu i zostają, żeby nie gubić ich stanu.
  const accountUsed = useRef(false);
  const githubUsed = useRef(false);
  accountUsed.current ||= accountSettingsOpen;
  githubUsed.current ||= githubModalOpen;

  return (
    <RepoFileContext.Provider value={addRepoFileAttachment}>
    <div
      className={[
        "studio-shell",
        sidebarOpen ? "sidebar-open" : "sidebar-closed",
        activeArtifact ? "has-artifact" : "",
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
      <ArtifactsPanel artifact={activeArtifact} onClose={() => setActiveArtifact(null)} />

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
              localStorage.setItem("kaskada_active_github_repo", repo);
            }}
            onSendFileToChat={(repo, filePath, fileContent) => {
              setSelectedGithubRepo(repo);
              localStorage.setItem("kaskada_active_github_repo", repo);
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
              textareaRef.current?.focus();
            }}
          />
        </Suspense>
      )}
    </div>
    </RepoFileContext.Provider>
  );
}

export default App;
