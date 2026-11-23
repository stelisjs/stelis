import type { SessionHealth } from "../services/terminals.js";

export interface KeptTerminals {
  load(): Promise<ReadonlyMap<string, SessionHealth[]>>;
  save(machineId: string, terminals: SessionHealth[] | undefined): void;
}
