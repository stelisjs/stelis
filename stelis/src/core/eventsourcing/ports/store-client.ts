import type { PageStore } from "../../../shared/page-bridge.js";
import type {
  CommandReceipt,
  PendingCommand,
  PendingQuery,
} from "../definitions/command.js";
import type { Envelope } from "../definitions/event.js";

/** What a store needs from the server: `StelisClient` in a page, an in-memory one in a test. */
export interface StoreClient {
  send(
    pending: PendingCommand,
    options: { await: false },
  ): Promise<CommandReceipt>;
  query<Result>(pending: PendingQuery<unknown, Result>): Promise<Result>;
  subscribe(
    listener: (snapshot: {
      events: readonly Envelope[];
      catchingUp?: boolean;
      /** States folded up to `position`, which `events` starts after. */
      start?: { position: number; states: Record<string, unknown> };
    }) => void,
  ): () => void;
}

export interface OpenStore extends PageStore {
  close(): void;
}
