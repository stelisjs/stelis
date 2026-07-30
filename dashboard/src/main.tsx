/// <reference types="vite/client" />
// The dashboard's entry, and the only file that knows it is being served rather
// than mounted by a test: which orchid to talk to, and the name this entry was
// mounted under, both injected by the UI host.

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { OrchidProvider } from "event-orchid/react";
import { App } from "./App.tsx";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <OrchidProvider url={import.meta.env.VITE_ORCHID_URL} app={import.meta.env.VITE_ORCHID_APP}>
      <App />
    </OrchidProvider>
  </StrictMode>,
);
