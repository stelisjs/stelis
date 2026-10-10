/// <reference types="vite/client" />
import { createRoot } from "react-dom/client";
import { App } from "../../../react-app/App.tsx";

export const stelisUrl = import.meta.env.VITE_STELIS_URL;
export const appName = import.meta.env.VITE_STELIS_APP;

createRoot(document.getElementById("root")!).render(<App url={stelisUrl} />);
