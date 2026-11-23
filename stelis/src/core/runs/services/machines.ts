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
import type {
  AnnouncedMachine,
  MachineLink,
  MachinePresence,
} from "../ports/machine-link.js";
import type { KeptTerminals } from "../ports/kept-terminals.js";
import type { Timers } from "../ports/timers.js";
import type { CommandInstance } from "./reaction-router.js";
import { isTerminal, type RunState } from "../projections/run-fold.js";
import type { SessionHealth, SessionTerminals } from "./terminals.js";
import { reason } from "../../../shared/reason.js";
import { DEFAULT_LOST_AFTER_MS, LiveMachines } from "./live-machines.js";

export const TERMINALS_CHANNEL = "stelis_terminals";

export const machineStream = (machineId: string): string =>
  `stelis.machine-${machineId}`;

const MachineTerminals = z.object({
  machineId: z.string(),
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
  link?: MachineLink;
  warn?: (message: string) => void;
  lostAfterMs?: number;
  timers?: Timers;
  kept?: KeptTerminals;
}

export class Machines implements MachinePresence {
  readonly #options: MachinesOptions;
  readonly #warn: (message: string) => void;
  readonly #started = new Map<
    string,
    { machine: string; groups: string[]; startedAt: Date }
  >();
  readonly #terminals = new Map<string, SessionHealth[]>();
  readonly #presence: LiveMachines;
  readonly #losing = new Set<string>();
  readonly #listeners = new Set<() => void>();
  readonly #stops: (() => void)[] = [];
  readonly #controller = new AbortController();
  #self: AnnouncedMachine | undefined;
  #onLost: (() => void) | undefined;
  #lost = false;
  #watching = false;

  constructor(options: MachinesOptions) {
    this.#options = options;
    this.#warn = options.warn ?? (() => {});
    this.#presence = new LiveMachines({
      lostAfterMs: this.#lostAfterMs,
      lost: (machineId) => void this.lose(machineId),
      ...(options.timers === undefined ? {} : { timers: options.timers }),
    });
  }

  get #lostAfterMs(): number {
    return this.#options.lostAfterMs ?? DEFAULT_LOST_AFTER_MS;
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
    for (const [machineId, terminals] of (await this.#options.kept?.load()) ??
      []) {
      if (this.#started.has(machineId)) {
        this.#terminals.set(machineId, terminals);
      } else {
        this.#options.kept?.save(machineId, undefined);
      }
    }
  }

  async announce(
    self: MachineIdentity,
    groups: readonly string[],
    terminals: Pick<SessionTerminals, "snapshot" | "onChange">,
    onLost: () => void,
  ): Promise<void> {
    this.#self = { ...self, groups: [...groups] };
    this.#onLost = onLost;
    await this.#options.log.append(MachineStarted.create(this.#self), {
      origin: "stelis",
      streamId: machineStream(self.machineId),
      expectedVersion: 0,
    });
    for (const [machineId, { machine }] of [...this.#started]) {
      if (machine === self.machine && machineId !== self.machineId) {
        await this.lose(machineId);
      }
    }
    const publish = () => {
      this.#options.signals
        .publish(TERMINALS_CHANNEL, {
          machineId: self.machineId,
          terminals: terminals.snapshot(),
        })
        .catch((err: unknown) =>
          this.#warn(`Sending this machine's terminals failed: ${reason(err)}`),
        );
    };
    publish();
    const unsubscribe = terminals.onChange(publish);
    let unreachable: ReturnType<typeof setTimeout> | undefined;
    const unlink =
      this.#options.link?.onConnection((open) => {
        clearTimeout(unreachable);
        if (open) {
          publish();
        } else {
          unreachable = setTimeout(() => this.#loseSelf(), this.#lostAfterMs);
        }
      }) ?? (() => {});
    this.#stops.push(() => {
      clearTimeout(unreachable);
      unlink();
      unsubscribe();
    });
  }

  watch(): void {
    this.#watching = true;
    if (this.#self !== undefined) {
      this.#presence.opened(this.#self);
    }
    for (const machineId of this.#started.keys()) {
      this.#expect(machineId);
    }
    const unsubscribe = this.#options.signals.subscribe(
      TERMINALS_CHANNEL,
      (message) => {
        const parsed = MachineTerminals.safeParse(message);
        if (!parsed.success) {
          return;
        }
        const { machineId, terminals } = parsed.data;
        const before = this.#terminals.get(machineId);
        this.#terminals.set(machineId, terminals);
        if (JSON.stringify(before) !== JSON.stringify(terminals)) {
          this.#options.kept?.save(machineId, terminals);
          this.#notify();
        }
      },
    );
    this.#stops.push(unsubscribe);
  }

  opened(machine: AnnouncedMachine): AnnouncedMachine[] {
    return this.#presence.opened(machine);
  }

  closed(machineId: string, clean: boolean): void {
    this.#presence.closed(machineId, clean && !this.#started.has(machineId));
  }

  async stop(): Promise<void> {
    for (const stop of this.#stops.splice(0)) {
      stop();
    }
    this.#presence.close();
    this.#controller.abort();
    const self = this.#self;
    if (self === undefined || this.#lost) {
      return;
    }
    try {
      await this.#options.log.append(
        MachineStopped.create({ ...self, reason: "stopped" }),
        {
          origin: "stelis",
          streamId: machineStream(self.machineId),
          expectedVersion: 1,
        },
      );
    } catch (err) {
      if (!(err instanceof ConcurrencyError)) {
        this.#warn(
          `Recording that this machine stopped failed: ${reason(err)}`,
        );
      }
    }
  }

  list(): MachineView[] {
    return [...this.#started].map(
      ([machineId, { machine, groups, startedAt }]) => ({
        machineId,
        machine,
        groups,
        startedAt: startedAt.toISOString(),
        terminals: this.#terminals.get(machineId) ?? [],
      }),
    );
  }

  terminals(): SessionHealth[] {
    return [...this.#started.keys()].flatMap(
      (machineId) => this.#terminals.get(machineId) ?? [],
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
          {
            origin: "stelis",
            streamId: machineStream(machineId),
            expectedVersion: 1,
          },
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
          .fail(run.runId, {
            reason: `Machine "${machine}" was lost before the run finished.`,
          })
          .catch((err: unknown) =>
            this.#warn(`Failing run ${run.runId} failed: ${reason(err)}`),
          );
      }
    } catch (err) {
      this.#warn(`Losing machine ${machineId} failed: ${reason(err)}`);
    } finally {
      this.#losing.delete(machineId);
    }
  }

  async #failCommand(
    instance: CommandInstance,
    machine: string,
  ): Promise<void> {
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

  #expect(machineId: string): void {
    const started = this.#started.get(machineId);
    if (started !== undefined && machineId !== this.#self?.machineId) {
      this.#presence.expect({
        machineId,
        machine: started.machine,
        groups: started.groups,
      });
    }
  }

  #loseSelf(): void {
    if (this.#lost) {
      return;
    }
    this.#lost = true;
    this.#onLost?.();
  }

  #fold(event: Envelope): void {
    if (MachineStarted.is(event)) {
      const { machineId, machine, groups } = event.payload;
      this.#started.set(machineId, {
        machine,
        groups,
        startedAt: event.timestamp,
      });
      if (this.#watching) {
        this.#expect(machineId);
      }
    } else if (MachineStopped.is(event)) {
      const { machineId } = event.payload;
      this.#started.delete(machineId);
      if (this.#terminals.delete(machineId)) {
        this.#options.kept?.save(machineId, undefined);
      }
      this.#presence.forget(machineId);
      if (
        event.payload.reason === "lost" &&
        machineId === this.#self?.machineId
      ) {
        this.#loseSelf();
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
