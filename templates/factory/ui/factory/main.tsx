import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StelisProvider } from "stelisjs/react";
import { App } from "./App.tsx";
import { StoreProvider } from "../../shared/store.ts";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StelisProvider app="factory">
      <StoreProvider>
        <App />
      </StoreProvider>
    </StelisProvider>
  </StrictMode>,
);
