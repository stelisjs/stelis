import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StelisProvider } from "stelisjs/react";
import { StoreProvider } from "../../shared/store.ts";
import { App } from "./App.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StelisProvider app="factory">
      <StoreProvider>
        <App />
      </StoreProvider>
    </StelisProvider>
  </StrictMode>,
);
