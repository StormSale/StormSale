import React from "react";
import ReactDOM from "react-dom/client";
import * as Sentry from "@sentry/react";
import { QueryClientProvider } from "@tanstack/react-query";
import App, { ErrorFallback, logErrorInDevelopment } from "./App.tsx";
import { queryClient } from "./lib/queryClient";
import { RoleQueryBridge } from "./hooks/useRoleQueries";
import { initErrorTracking } from "./lib/errorTracking";
import { initPwaServiceWorker } from "./lib/pwa";
import { PwaUpdateBanner } from "./components/shared/PwaUpdateBanner";
import { initUIStateCache } from "./lib/uiStateCache";
import { initWebVitals } from "./lib/webVitals";
import "./index.css";

// Error tracking has to be initialised before the tree is rendered so the
// React error boundary can report uncaught exceptions. Without a DSN this is a
// no-op and nothing is ever sent.
initErrorTracking();
initPwaServiceWorker();
initWebVitals();

// Drop malformed, outdated, or expired persisted filter state before the
// first render so the cache can never feed an off-schema value into the UI.
initUIStateCache();

ReactDOM.createRoot(document.getElementById("root")!, {
  onCaughtError: import.meta.env.DEV
    ? undefined
    : () => {
        // React 19 logs caught render errors by default. Suppress that output in production.
      },
}).render(
  <React.StrictMode>
    <Sentry.ErrorBoundary fallback={<ErrorFallback />} onError={logErrorInDevelopment}>
      <QueryClientProvider client={queryClient}>
        <RoleQueryBridge />
        <PwaUpdateBanner />
        <App />
      </QueryClientProvider>
    </Sentry.ErrorBoundary>
  </React.StrictMode>,
);
