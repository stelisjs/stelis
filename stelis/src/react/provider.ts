import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useMemo,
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
  const kindsKey = kinds?.join(",");
  const client = useMemo(
    () => new StelisClient({ url, app, kinds: kindsKey?.split(",") as EventKind[] | undefined }),
    [url, app, kindsKey],
  );
  useEffect(() => () => client.close(), [client]);
  return createElement(StelisContext.Provider, { value: client }, props.children);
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
