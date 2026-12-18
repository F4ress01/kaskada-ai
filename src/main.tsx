import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import "./index.css";
import "./ui3/ui3.css";
import { migrateLocalStorageEncryption } from "./utils/crypto.ts";
import { SharedView } from "./components/SharedView.tsx";
import { parseShareHash } from "./utils/share.ts";

const sharedId = typeof window !== "undefined" ? parseShareHash(window.location.hash) : null;

if (sharedId) {
  // Udostępniona rozmowa (tylko do odczytu): bez ładowania aplikacji i danych lokalnych.
  createRoot(document.getElementById("root")!).render(<SharedView shareId={sharedId} />);
} else {
  if (typeof localStorage !== "undefined") {
    migrateLocalStorageEncryption(localStorage);
  }
  createRoot(document.getElementById("root")!).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}

// PWA: instalacja na ekranie głównym i start bez sieci (tylko w wersji produkcyjnej).
if (import.meta.env.PROD && typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
  });
}
