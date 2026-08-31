/// <reference types="vite/client" />
// The relative-path UI: it mounts the same fixture app the React client's own
// tests render, so serving it proves the `useProjection` module graph loads
// through Vite.
import { createRoot } from "react-dom/client";
import { App } from "../../../react-app/App.tsx";

// Injected by the UI host: which stelis to talk to, and the name this entry was
// mounted under. Exported so a test can read them out of the transformed module.
export const stelisUrl = import.meta.env.VITE_STELIS_URL;
export const appName = import.meta.env.VITE_STELIS_APP;

createRoot(document.getElementById("root")!).render(<App url={stelisUrl} />);
