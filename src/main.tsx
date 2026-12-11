import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("root element not found");

const start = () =>
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );

// In a plain browser during development, fake the backend so the UI can be
// previewed and screenshotted (see dev/mockBackend.ts). Dropped from builds.
if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) {
  void import("./dev/mockBackend").then(start);
} else {
  start();
}
