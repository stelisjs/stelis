export const PAGE_BRIDGE = "__stelis__";

export interface PageOutcome {
  status: "done" | "rejected";
  reason?: string;
}

export type PageDispatch =
  | { commandId: string; handled: boolean }
  | { outcome: PageOutcome };

export interface PageStore {
  readonly commands: readonly string[];
  readonly system?: boolean;
  dispatch(type: string, payload: unknown): Promise<PageDispatch>;
  state(): unknown;
  position(): number;
}

export interface PageBridge {
  readonly stores: PageStore[];
}

export function pageBridge(): PageBridge {
  const host = globalThis as unknown as Record<string, PageBridge | undefined>;
  return (host[PAGE_BRIDGE] ??= { stores: [] });
}
