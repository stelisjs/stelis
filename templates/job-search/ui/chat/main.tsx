import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Chat, StelisProvider } from "stelisjs/react";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StelisProvider app="job-search">
      <Chat dynamicBots launcher="page" />
    </StelisProvider>
  </StrictMode>,
);
