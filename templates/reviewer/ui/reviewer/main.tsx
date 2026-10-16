import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StelisProvider } from "stelisjs/react";
import { App } from "./App.tsx";
import { StoreProvider } from "./store/store.ts";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StelisProvider app="reviewer">
      <StoreProvider>
        <App />
      </StoreProvider>
    </StelisProvider>
  </StrictMode>,
);
