import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import "./index.css";
import "./ui3/ui3.css";
import { migrateLocalStorageEncryption } from "./utils/crypto.ts";
import { applyUiVersion, readUiVersion } from "./utils/uiVersion.ts";

if (typeof localStorage !== "undefined") {
  migrateLocalStorageEncryption(localStorage);
}
applyUiVersion(readUiVersion(typeof localStorage === "undefined" ? null : localStorage));

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);

// PWA: instalacja na ekranie głównym i start bez sieci (tylko w wersji produkcyjnej).
if (import.meta.env.PROD && typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
  });
}
