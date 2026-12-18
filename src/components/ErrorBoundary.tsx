import { recordError } from "../utils/errorLog";
import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: "",
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : "Wystąpił nieoczekiwany błąd aplikacji.",
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Application ErrorBoundary:", error, errorInfo);
    recordError("error", error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: "100vh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "24px",
            background: "var(--bg)",
            color: "var(--text)",
          }}
        >
          <div
            style={{
              maxWidth: "460px",
              width: "100%",
              padding: "24px",
              borderRadius: "14px",
              background: "var(--bg-elevated)",
              border: "1px solid var(--border-strong)",
            }}
          >
            <h2 style={{ margin: "0 0 10px", fontSize: "18px" }}>
              Wystąpił błąd aplikacji
            </h2>
            <p
              style={{
                margin: "0 0 16px",
                fontSize: "13px",
                color: "var(--text-muted)",
                wordBreak: "break-word",
              }}
            >
              {this.state.message}
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.location.reload()}
            >
              Odśwież aplikację
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
