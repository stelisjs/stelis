import type { MachineIdentity } from "../services/command-claims.js";

export interface AnnouncedMachine extends MachineIdentity {
  groups: string[];
}

export interface MachineLink {
  join(): Promise<AnnouncedMachine[]>;
  onConnection(listener: (open: boolean) => void): () => void;
}

export interface MachinePresence {
  opened(machine: AnnouncedMachine): AnnouncedMachine[];
  closed(machineId: string, clean: boolean): void;
}
