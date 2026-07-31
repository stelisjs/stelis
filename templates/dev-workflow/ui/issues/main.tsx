// The provider carries the connection to the orchid server: served by
// `orchid start` it is injected, run standalone under plain `vite` it comes from
// `VITE_ORCHID_URL` (default http://localhost:1234).
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { OrchidProvider } from "event-orchid/react";
import { App } from "./App.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <OrchidProvider app="issues">
      <App />
    </OrchidProvider>
  </StrictMode>,
);
