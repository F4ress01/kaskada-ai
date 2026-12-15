import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import "./index.css";
import "./ui-v2.css";
import { applyUiVersion, readUiVersion } from "./utils/uiVersion.ts";

applyUiVersion(readUiVersion(typeof localStorage === "undefined" ? null : localStorage));

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
