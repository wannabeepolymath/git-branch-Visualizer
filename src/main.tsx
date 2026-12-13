import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("root element not found");

/** A render error shows what broke and a way out, not a blank window. */
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  render() {
    if (this.state.error === null) return this.props.children;
    return (
      <main className="window grid place-items-center">
        <div className="blank">
          <h2>Something went wrong</h2>
          <p className="select-text">{String(this.state.error)}</p>
          <button className="btn primary" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      </main>
    );
  }
}

const start = () =>
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  );

// In a plain browser during development, fake the backend so the UI can be
// previewed and screenshotted (see dev/mockBackend.ts). Dropped from builds.
// The bare URL opens the website instead; any query (?app, ?theme=…) opens the app.
if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) {
  if (location.search) void import("./dev/mockBackend").then(start);
  else location.replace("/website/");
} else {
  start();
}
