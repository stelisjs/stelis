import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { servedUi } from "../shared/served-ui.js";
import { StelisClient, type StelisToken } from "./client.js";

export const DEFAULT_STELIS_URL = "http://localhost:1234";

const StelisContext = createContext<StelisClient | undefined>(undefined);

export interface StelisProviderProps {
  url?: string;
  app?: string;
  token?: StelisToken;
  children?: ReactNode;
}

/**
 * Carries the server connection every hook uses. One WebSocket per provider,
 * shared by every store mounted under it, streaming commands as well as events
 * so a store can fold the commands in its union.
 */
export function StelisProvider(props: StelisProviderProps) {
  const { url = defaultUrl(), app, token } = props;
  const key = JSON.stringify([url, app]);
  const [connection, setConnection] = useState(() => ({
    key,
    client: connect(url, app, token),
  }));
  if (connection.key !== key) {
    setConnection({ key, client: connect(url, app, token) });
  }
  const { client } = connection;
  useEffect(() => client.setToken(token), [client, token]);
  useEffect(() => () => client.close(), [client]);
  return createElement(
    StelisContext.Provider,
    { value: client },
    props.children,
  );
}

function connect(
  url: string,
  app: string | undefined,
  token: StelisToken | undefined,
) {
  return new StelisClient({
    url,
    app,
    kinds: ["event", "command"],
    snapshot: servedUi()?.snapshot,
    token,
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
  const served = servedUi();
  if (served !== undefined) {
    return served.url ?? location.origin;
  }
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  return env?.VITE_STELIS_URL ?? DEFAULT_STELIS_URL;
}
