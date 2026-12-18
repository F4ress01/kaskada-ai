import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { LockScreen } from "./components/LockScreen.tsx";
import "./index.css";
import "./ui3/ui3.css";
import { migrateLocalStorageEncryption } from "./utils/crypto.ts";
import { installErrorReporting } from "./utils/errorLog.ts";
import { isPasswordProtected } from "./utils/lock.ts";

const root = createRoot(document.getElementById("root")!);

function start() {
  if (typeof localStorage !== "undefined") migrateLocalStorageEncryption(localStorage);
  installErrorReporting();
  root.render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}

// Dane chronione hasłem: najpierw odblokowanie, dopiero potem wczytanie aplikacji (stan jest czytany synchronicznie).
if (typeof localStorage !== "undefined" && isPasswordProtected()) {
  root.render(<LockScreen onUnlocked={start} />);
} else {
  start();
}

// PWA: instalacja na ekranie głównym i start bez sieci (tylko w wersji produkcyjnej).
if (import.meta.env.PROD && typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
  });
}
