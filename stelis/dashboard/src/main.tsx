/// <reference types="vite/client" />
// The dashboard's entry, and the only file that knows it is being served rather
// than mounted by a test: which stelis to talk to, and the name this entry was
// mounted under, both injected by the UI host.

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StelisProvider } from "stelisjs/react";
import { App } from "./App.tsx";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StelisProvider
      url={import.meta.env.VITE_STELIS_URL}
      app={import.meta.env.VITE_STELIS_APP}
      kinds={["event", "command"]}
    >
      <App />
    </StelisProvider>
  </StrictMode>,
);
