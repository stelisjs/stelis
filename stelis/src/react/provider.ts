// The server connection everything else here reads from: the provider that
// carries it and the hook that reaches it. Its own module so a component can
// take the client without importing the entrypoint that exports the component.
//
// Written with `createElement` rather than JSX, as the rest of this entrypoint
// is: it compiles with the package and needs no JSX toolchain of its own.

import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from "react";
import { StelisClient } from "./client.js";

// Where a UI looks for the server when nothing says otherwise.
export const DEFAULT_STELIS_URL = "http://localhost:1234";

const StelisContext = createContext<StelisClient | undefined>(undefined);

export interface StelisProviderProps {
  // Base URL of the Stelis server. Defaults to `VITE_STELIS_URL`, then
  // `http://localhost:1234`.
  url?: string;
  // Names this UI in the `origin` of everything it emits (`ui:<app>`).
  app?: string;
  children?: ReactNode;
}

/**
 * Carries the server connection every hook uses. One `EventSource` per
 * provider, shared by every projection mounted under it.
 */
export function StelisProvider(props: StelisProviderProps) {
  const { url = defaultUrl(), app } = props;
  const client = useMemo(() => new StelisClient({ url, app }), [url, app]);
  useEffect(() => () => client.close(), [client]);
  return createElement(StelisContext.Provider, { value: client }, props.children);
}

// The provider's client. Exported because a UI that needs the raw connection
// (the dashboard's event log) should share it rather than open a second one.
export function useStelisClient(): StelisClient {
  const client = useContext(StelisContext);
  if (client === undefined) {
    throw new Error("Stelis hooks must be used inside an <StelisProvider>.");
  }
  return client;
}

// Vite substitutes `import.meta.env` at build time; under plain Node (a test, a
// server-side import) there is nothing there to read.
function defaultUrl(): string {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  return env?.VITE_STELIS_URL ?? DEFAULT_STELIS_URL;
}
