import type {
  AnnouncedMachine,
  MachinePresence,
} from "../ports/machine-link.js";

export const DEFAULT_LOST_AFTER_MS = 30_000;

export interface LiveMachinesOptions {
  lostAfterMs?: number;
  lost?(machineId: string): void;
}

interface Away {
  machine: AnnouncedMachine;
  timer: ReturnType<typeof setTimeout>;
}

export class LiveMachines implements MachinePresence {
  readonly #options: LiveMachinesOptions;
  readonly #open = new Map<string, AnnouncedMachine>();
  readonly #away = new Map<string, Away>();
  #closed = false;

  constructor(options: LiveMachinesOptions = {}) {
    this.#options = options;
  }

  opened(machine: AnnouncedMachine): AnnouncedMachine[] {
    this.#return(machine.machineId);
    this.#open.set(machine.machineId, machine);
    return this.list().filter((other) => other.machineId !== machine.machineId);
  }

  closed(machineId: string, clean: boolean): void {
    const machine = this.#open.get(machineId);
    if (machine === undefined) {
      return;
    }
    this.#open.delete(machineId);
    if (!clean) {
      this.#leave(machine);
    }
  }

  expect(machine: AnnouncedMachine): void {
    if (
      !this.#open.has(machine.machineId) &&
      !this.#away.has(machine.machineId)
    ) {
      this.#leave(machine);
    }
  }

  forget(machineId: string): void {
    this.#return(machineId);
    this.#open.delete(machineId);
  }

  list(): AnnouncedMachine[] {
    return [
      ...this.#open.values(),
      ...[...this.#away.values()].map(({ machine }) => machine),
    ];
  }

  close(): void {
    this.#closed = true;
    for (const { timer } of this.#away.values()) {
      clearTimeout(timer);
    }
    this.#away.clear();
  }

  #leave(machine: AnnouncedMachine): void {
    if (this.#closed) {
      return;
    }
    const timer = setTimeout(() => {
      this.#away.delete(machine.machineId);
      this.#options.lost?.(machine.machineId);
    }, this.#options.lostAfterMs ?? DEFAULT_LOST_AFTER_MS);
    this.#away.set(machine.machineId, { machine, timer });
  }

  #return(machineId: string): void {
    const away = this.#away.get(machineId);
    if (away !== undefined) {
      clearTimeout(away.timer);
      this.#away.delete(machineId);
    }
  }
}
