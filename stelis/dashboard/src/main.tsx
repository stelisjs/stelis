/// <reference types="vite/client" />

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
