import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StelisProvider } from "stelisjs/react";
import { App } from "./App.tsx";
import { JobPagePrototype } from "./prototype/JobPagePrototype.tsx";
import { JobWorkspacePrototype } from "./prototype/JobWorkspacePrototype.tsx";
import { StoreProvider } from "./store.ts";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StelisProvider app="job-search">
      <StoreProvider>
        {location.pathname === "/prototype/job-page" ? (
          <JobPagePrototype />
        ) : location.pathname === "/prototype/job-page-2" ? (
          <JobWorkspacePrototype />
        ) : (
          <App />
        )}
      </StoreProvider>
    </StelisProvider>
  </StrictMode>,
);
