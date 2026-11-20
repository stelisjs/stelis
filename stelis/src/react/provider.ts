import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { servedUi } from "../shared/served-ui.js";
import { StelisClient } from "./client.js";

export const DEFAULT_STELIS_URL = "http://localhost:1234";

const StelisContext = createContext<StelisClient | undefined>(undefined);

export interface StelisProviderProps {
  url?: string;
  app?: string;
  children?: ReactNode;
}

/**
 * Carries the server connection every hook uses. One `EventSource` per
 * provider, shared by every store mounted under it, streaming commands as well
 * as events so a store can fold the commands in its union.
 */
export function StelisProvider(props: StelisProviderProps) {
  const { url = defaultUrl(), app } = props;
  const key = JSON.stringify([url, app]);
  const [connection, setConnection] = useState(() => ({ key, client: connect(url, app) }));
  if (connection.key !== key) {
    setConnection({ key, client: connect(url, app) });
  }
  const { client } = connection;
  useEffect(() => () => client.close(), [client]);
  return createElement(StelisContext.Provider, { value: client }, props.children);
}

function connect(url: string, app: string | undefined) {
  return new StelisClient({
    url,
    app,
    kinds: ["event", "command"],
    snapshot: servedUi()?.snapshot,
  });
}

export function useStelisClient(): StelisClient {
  const client = useContext(StelisContext);
  if (client === undefined) {
    throw new Error("Stelis hooks must be used inside an <StelisProvider>.");
  }
  return client;
}

function defaultUrl(): string {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  return servedUi()?.url ?? env?.VITE_STELIS_URL ?? DEFAULT_STELIS_URL;
}
