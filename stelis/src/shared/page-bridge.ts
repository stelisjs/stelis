export const PAGE_BRIDGE = "__stelis__";

export interface PageOutcome {
  status: "done" | "rejected" | "failed" | "pending";
  result?: Record<string, unknown>;
  reason?: string;
}

export interface PageStore {
  readonly commands: readonly string[];
  dispatch(type: string, payload: unknown): Promise<PageOutcome>;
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
