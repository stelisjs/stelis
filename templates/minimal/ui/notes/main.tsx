import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { OrchidProvider } from "event-orchid/react";
import { App } from "./App.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <OrchidProvider app="notes">
      <App />
    </OrchidProvider>
  </StrictMode>,
);
