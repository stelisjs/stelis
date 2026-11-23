import type { Envelope } from "../../eventsourcing/definitions/event.js";

export interface StoredCommand {
  command: Envelope;
  claimedBy?: { machineId: string; machine: string };
  runIds: string[];
}

export interface StoredInstance {
  processManagerId: string;
  name: string;
  startedAtPosition: number;
  triggerEventId?: string;
}

export interface StoredDebounce {
  processManager: string;
  triggerPosition: number;
  at: string;
}

export interface StoredPending {
  processManagerId: string;
  processManager: string;
  triggerPosition: number;
}

/** What the router worked out from the log up to and including `position`. */
export interface StoredRouterState {
  position: number;
  /** The id of the entry at `position`, which tells this log from another. */
  entryId?: string;
  /** The commands this router waits on a claim for, sorted. */
  waitsForClaim: string[];
  commands: StoredCommand[];
  instances: StoredInstance[];
  /** The `scheduledAt` of the last tick, by timer key. */
  cronTicks: Record<string, string>;
  debounced?: StoredDebounce[];
  pending?: StoredPending[];
}

export interface RouterState {
  load(): Promise<StoredRouterState | undefined>;
  save(state: StoredRouterState): Promise<void>;
}
