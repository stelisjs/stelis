import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StelisProvider } from "event-stelis/react";
import { App } from "./App.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StelisProvider app="notes">
      <App />
    </StelisProvider>
  </StrictMode>,
);
