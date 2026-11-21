import { z } from "zod";
import type { Envelope } from "../../eventsourcing/definitions/event.js";
import type { EventLog } from "../../eventsourcing/services/event-log.js";
import { ConcurrencyError } from "../../eventsourcing/errors/event-errors.js";
import {
  CommandFailed,
  MachineStarted,
  MachineStopped,
} from "../../system/events/stelis-events.js";
import { commandStream, type MachineIdentity } from "./command-claims.js";
import type { Signals } from "../ports/signals.js";
import type { CommandInstance } from "./reaction-router.js";
import { isTerminal, type RunState } from "../projections/run-fold.js";
import type { SessionHealth, SessionTerminals } from "./terminals.js";
import { reason } from "../../../shared/reason.js";

export const MACHINES_CHANNEL = "stelis_machines";

export const machineStream = (machineId: string): string => `stelis.machine-${machineId}`;

const DEFAULT_HEARTBEAT_MS = 5_000;
const DEFAULT_LOST_AFTER_MS = 30_000;

const Heartbeat = z.object({
  machineId: z.string(),
  machine: z.string(),
  terminals: z.array(
    z.looseObject({
      runId: z.string(),
      runType: z.string(),
      status: z.enum(["running", "exited"]),
    }),
  ),
});

export interface MachineView {
  machineId: string;
  machine: string;
  groups: string[];
  startedAt: string;
  lastSeenAt?: string;
  terminals: SessionHealth[];
}

export interface MachinesOptions {
  log: EventLog;
  signals: Signals;
  commands(): readonly CommandInstance[];
  runs: {
    all(): RunState[];
    fail(runId: string, data: Record<string, unknown>): Promise<unknown>;
  };
  warn?: (message: string) => void;
  heartbeatMs?: number;
  lostAfterMs?: number;
}

interface Seen {
  at: number;
  terminals: SessionHealth[];
}

export class Machines {
  readonly #options: MachinesOptions;
  readonly #warn: (message: string) => void;
  readonly #started = new Map<string, { machine: string; groups: string[]; startedAt: Date }>();
  readonly #seen = new Map<string, Seen>();
  readonly #losing = new Set<string>();
  readonly #listeners = new Set<() => void>();
  readonly #stops: (() => void)[] = [];
  readonly #controller = new AbortController();
  #self: MachineIdentity | undefined;
  #onLost: (() => void) | undefined;
  #lost = false;
  #watchingSince = 0;

  constructor(options: MachinesOptions) {
    this.#options = options;
    this.#warn = options.warn ?? (() => {});
  }

  get #heartbeatMs(): number {
    return this.#options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  }

  async start(): Promise<void> {
    const { signal } = this.#controller;
    await new Promise<void>((resolve, reject) => {
      const events = this.#options.log.readThenLive({
        types: [MachineStarted.name, MachineStopped.name],
        signal,
        onCaughtUp: resolve,
      });
      void (async () => {
        for await (const event of events) {
          this.#fold(event);
        }
      })().catch((err: unknown) => {
        this.#warn(`Machines live tail stopped: ${reason(err)}`);
        reject(err);
      });
    });
  }

  async announce(
    self: MachineIdentity,
    groups: readonly string[],
    terminals: Pick<SessionTerminals, "snapshot" | "onChange">,
    onLost: () => void,
  ): Promise<void> {
    this.#self = self;
    this.#onLost = onLost;
    await this.#options.log.append(MachineStarted.create({ ...self, groups: [...groups] }), {
      origin: "stelis",
      streamId: machineStream(self.machineId),
      expectedVersion: 0,
    });
    for (const [machineId, { machine }] of [...this.#started]) {
      if (machine === self.machine && machineId !== self.machineId) {
        await this.lose(machineId);
      }
    }
    const beat = () => {
      this.#options.signals
        .publish(MACHINES_CHANNEL, { ...self, terminals: terminals.snapshot() })
        .catch((err: unknown) => this.#warn(`Sending a heartbeat failed: ${reason(err)}`));
    };
    beat();
    const timer = setInterval(beat, this.#heartbeatMs);
    const unsubscribe = terminals.onChange(beat);
    this.#stops.push(() => {
      clearInterval(timer);
      unsubscribe();
    });
  }

  watch(): void {
    this.#watchingSince = Date.now();
    const unsubscribe = this.#options.signals.subscribe(MACHINES_CHANNEL, (message) => {
      const parsed = Heartbeat.safeParse(message);
      if (!parsed.success) {
        return;
      }
      const { machineId, terminals } = parsed.data;
      const before = this.#seen.get(machineId);
      this.#seen.set(machineId, { at: Date.now(), terminals });
      if (JSON.stringify(before?.terminals) !== JSON.stringify(terminals)) {
        this.#notify();
      }
    });
    const timer = setInterval(() => this.#check(), this.#heartbeatMs);
    this.#stops.push(() => {
      clearInterval(timer);
      unsubscribe();
    });
  }

  async stop(): Promise<void> {
    for (const stop of this.#stops.splice(0)) {
      stop();
    }
    this.#controller.abort();
    const self = this.#self;
    if (self === undefined || this.#lost) {
      return;
    }
    try {
      await this.#options.log.append(MachineStopped.create({ ...self, reason: "stopped" }), {
        origin: "stelis",
        streamId: machineStream(self.machineId),
        expectedVersion: 1,
      });
    } catch (err) {
      if (!(err instanceof ConcurrencyError)) {
        this.#warn(`Recording that this machine stopped failed: ${reason(err)}`);
      }
    }
  }

  list(): MachineView[] {
    return [...this.#started].map(([machineId, { machine, groups, startedAt }]) => {
      const seen = this.#seen.get(machineId);
      return {
        machineId,
        machine,
        groups,
        startedAt: startedAt.toISOString(),
        ...(seen === undefined ? {} : { lastSeenAt: new Date(seen.at).toISOString() }),
        terminals: seen?.terminals ?? [],
      };
    });
  }

  terminals(): SessionHealth[] {
    return [...this.#started.keys()].flatMap(
      (machineId) => this.#seen.get(machineId)?.terminals ?? [],
    );
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async lose(machineId: string): Promise<void> {
    if (this.#losing.has(machineId)) {
      return;
    }
    this.#losing.add(machineId);
    try {
      const machine = this.#started.get(machineId)?.machine ?? machineId;
      try {
        await this.#options.log.append(
          MachineStopped.create({ machineId, machine, reason: "lost" }),
          { origin: "stelis", streamId: machineStream(machineId), expectedVersion: 1 },
        );
      } catch (err) {
        if (err instanceof ConcurrencyError) {
          return;
        }
        throw err;
      }
      for (const instance of this.#options.commands()) {
        if (instance.machineId === machineId) {
          await this.#failCommand(instance, machine);
        }
      }
      for (const run of this.#options.runs.all()) {
        if (run.machineId !== machineId || isTerminal(run.status)) {
          continue;
        }
        await this.#options.runs
          .fail(run.runId, { reason: `Machine "${machine}" was lost before the run finished.` })
          .catch((err: unknown) => this.#warn(`Failing run ${run.runId} failed: ${reason(err)}`));
      }
    } catch (err) {
      this.#warn(`Losing machine ${machineId} failed: ${reason(err)}`);
    } finally {
      this.#losing.delete(machineId);
    }
  }

  async #failCommand(instance: CommandInstance, machine: string): Promise<void> {
    const { commandId, command } = instance;
    try {
      await this.#options.log.append(
        CommandFailed.create({
          commandId,
          command,
          reason: `Machine "${machine}" was lost before the command finished.`,
        }),
        {
          origin: "stelis",
          causationId: commandId,
          streamId: commandStream(commandId),
          expectedVersion: 1,
        },
      );
    } catch (err) {
      if (!(err instanceof ConcurrencyError)) {
        this.#warn(`Failing command ${commandId} failed: ${reason(err)}`);
      }
    }
  }

  #check(): void {
    const lostAfter = this.#options.lostAfterMs ?? DEFAULT_LOST_AFTER_MS;
    const now = Date.now();
    for (const [machineId, { startedAt }] of this.#started) {
      const last =
        this.#seen.get(machineId)?.at ?? Math.max(this.#watchingSince, startedAt.getTime());
      if (now - last > lostAfter) {
        void this.lose(machineId);
      }
    }
  }

  #fold(event: Envelope): void {
    if (MachineStarted.is(event)) {
      const { machineId, machine, groups } = event.payload;
      this.#started.set(machineId, { machine, groups, startedAt: event.timestamp });
    } else if (MachineStopped.is(event)) {
      const { machineId } = event.payload;
      this.#started.delete(machineId);
      this.#seen.delete(machineId);
      if (event.payload.reason === "lost" && machineId === this.#self?.machineId) {
        this.#lost = true;
        this.#onLost?.();
      }
    } else {
      return;
    }
    this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (err) {
        this.#warn(`A machines listener threw: ${reason(err)}`);
      }
    }
  }
}
