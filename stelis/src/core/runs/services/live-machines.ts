import type {
  AnnouncedMachine,
  MachinePresence,
} from "../ports/machine-link.js";
import type { Timers } from "../ports/timers.js";
import { MemoryTimers } from "./memory-timers.js";

export const DEFAULT_LOST_AFTER_MS = 30_000;

const MACHINE_KEY = "machine:";

export interface LiveMachinesOptions {
  lostAfterMs?: number;
  lost?(machineId: string): void;
  timers?: Timers;
}

export class LiveMachines implements MachinePresence {
  readonly #options: LiveMachinesOptions;
  readonly #timers: Timers;
  readonly #open = new Map<string, AnnouncedMachine>();
  readonly #away = new Map<string, AnnouncedMachine>();
  #closed = false;

  constructor(options: LiveMachinesOptions = {}) {
    this.#options = options;
    this.#timers = options.timers ?? new MemoryTimers();
    this.#timers.onFire((key) => {
      if (this.#closed || !key.startsWith(MACHINE_KEY)) {
        return;
      }
      const machineId = key.slice(MACHINE_KEY.length);
      this.#away.delete(machineId);
      if (!this.#open.has(machineId)) {
        this.#options.lost?.(machineId);
      }
    });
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
    return [...this.#open.values(), ...this.#away.values()];
  }

  close(): void {
    this.#closed = true;
    for (const machineId of this.#away.keys()) {
      this.#timers.clear(machineKey(machineId));
    }
    this.#away.clear();
  }

  #leave(machine: AnnouncedMachine): void {
    if (this.#closed) {
      return;
    }
    this.#away.set(machine.machineId, machine);
    const key = machineKey(machine.machineId);
    if (this.#timers.at(key) === undefined) {
      this.#timers.set(
        key,
        new Date(
          Date.now() + (this.#options.lostAfterMs ?? DEFAULT_LOST_AFTER_MS),
        ),
      );
    }
  }

  #return(machineId: string): void {
    this.#away.delete(machineId);
    this.#timers.clear(machineKey(machineId));
  }
}

function machineKey(machineId: string): string {
  return `${MACHINE_KEY}${machineId}`;
}
