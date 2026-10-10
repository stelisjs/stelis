import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { StelisClient } from "./client.js";
import type { EventKind } from "../event-store/event.js";

export const DEFAULT_STELIS_URL = "http://localhost:1234";

const StelisContext = createContext<StelisClient | undefined>(undefined);

export interface StelisProviderProps {
  url?: string;
  app?: string;
  kinds?: EventKind[];
  children?: ReactNode;
}

/**
 * Carries the server connection every hook uses. One `EventSource` per
 * provider, shared by every projection mounted under it.
 */
export function StelisProvider(props: StelisProviderProps) {
  const { url = defaultUrl(), app, kinds } = props;
  const key = JSON.stringify([url, app, kinds]);
  const [connection, setConnection] = useState(() => ({ key, client: connect(url, app, kinds) }));
  if (connection.key !== key) setConnection({ key, client: connect(url, app, kinds) });
  const { client } = connection;
  useEffect(() => () => client.close(), [client]);
  return createElement(StelisContext.Provider, { value: client }, props.children);
}

function connect(url: string, app: string | undefined, kinds: EventKind[] | undefined) {
  return new StelisClient({ url, app, kinds: kinds && [...kinds] });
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
  return env?.VITE_STELIS_URL ?? DEFAULT_STELIS_URL;
}
