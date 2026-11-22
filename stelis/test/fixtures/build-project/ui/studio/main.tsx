/// <reference types="vite/client" />
import { createRoot } from "react-dom/client";
import { StelisProvider } from "stelisjs/react";

createRoot(document.getElementById("root")!).render(
  <StelisProvider app={import.meta.env.VITE_STELIS_APP}>
    <p>studio</p>
  </StelisProvider>,
);
