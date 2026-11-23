import type { Envelope } from "../../eventsourcing/definitions/event.js";
import type { EventLog } from "../../eventsourcing/services/event-log.js";
import { parseCron, type CronSchedule } from "./cron-schedule.js";
import { CronTriggered } from "../../system/events/stelis-events.js";
import {
  processManagerTriggers,
  type RegisteredProcessManager,
} from "../definitions/reaction.js";
import type { Timers } from "../ports/timers.js";
import { reason } from "../../../shared/reason.js";

interface ScheduledProcessManager {
  key: string;
  name: string;
  expression: string;
  schedule: CronSchedule;
  lastTick?: string;
  nextAt?: number;
}

export function cronKey(processManager: string, expression: string): string {
  return `cron:${processManager}:${expression}`;
}

export class CronScheduler {
  readonly #entries = new Map<string, ScheduledProcessManager>();
  readonly #log: EventLog;
  readonly #timers: Timers;
  readonly #warn: (message: string) => void;
  readonly #pending = new Set<Promise<void>>();
  #signal: AbortSignal | undefined;

  constructor(
    log: EventLog,
    processManagers: readonly RegisteredProcessManager[],
    timers: Timers,
    warn: (message: string) => void,
  ) {
    this.#log = log;
    this.#timers = timers;
    this.#warn = warn;
    for (const def of processManagers) {
      for (const trigger of processManagerTriggers(def)) {
        if (trigger.kind === "cron") {
          const key = cronKey(def.name, trigger.expression);
          this.#entries.set(key, {
            key,
            name: def.name,
            expression: trigger.expression,
            schedule: parseCron(trigger.expression),
          });
        }
      }
    }
  }

  observe(event: Envelope): void {
    if (!CronTriggered.is(event)) {
      return;
    }
    const { processManager, expression, scheduledAt } = event.payload;
    const entry = this.#entries.get(cronKey(processManager, expression));
    if (
      entry !== undefined &&
      (entry.lastTick === undefined || scheduledAt > entry.lastTick)
    ) {
      entry.lastTick = scheduledAt;
    }
  }

  ticks(): Record<string, string> {
    const ticks: Record<string, string> = {};
    for (const entry of this.#entries.values()) {
      if (entry.lastTick !== undefined) {
        ticks[entry.key] = entry.lastTick;
      }
    }
    return ticks;
  }

  restore(ticks: Record<string, string>): void {
    for (const entry of this.#entries.values()) {
      entry.lastTick = ticks[entry.key];
    }
  }

  start(signal: AbortSignal): void {
    if (signal.aborted) {
      return;
    }
    this.#signal = signal;
    signal.addEventListener(
      "abort",
      () => {
        for (const entry of this.#entries.values()) {
          this.#timers.clear(entry.key);
          entry.nextAt = undefined;
        }
      },
      { once: true },
    );
    for (const entry of this.#entries.values()) {
      if (entry.lastTick === undefined) {
        const pending = this.#timers.at(entry.key)?.getTime();
        this.#arm(entry, pending ?? entry.schedule.next(new Date()).getTime());
      } else {
        this.#arm(
          entry,
          entry.schedule.next(new Date(entry.lastTick)).getTime(),
        );
      }
    }
  }

  fire(key: string): void {
    const entry = this.#entries.get(key);
    const signal = this.#signal;
    if (entry?.nextAt === undefined || signal === undefined || signal.aborted) {
      return;
    }
    if (Date.now() < entry.nextAt) {
      this.#arm(entry, entry.nextAt);
      return;
    }
    const scheduledAt = new Date(entry.nextAt).toISOString();
    entry.nextAt = undefined;
    const pending = this.#log
      .append(
        CronTriggered.create({
          processManager: entry.name,
          expression: entry.expression,
          scheduledAt,
        }),
        { origin: "stelis" },
      )
      .then(
        () => {},
        (err: unknown) => {
          this.#warn(
            `Process manager "${entry.name}" could not record its scheduled trigger: ${reason(err)}`,
          );
        },
      )
      .finally(() => {
        this.#pending.delete(pending);
        if (!signal.aborted) {
          this.#arm(entry, entry.schedule.next(new Date()).getTime());
        }
      });
    this.#pending.add(pending);
  }

  async drain(): Promise<void> {
    await Promise.allSettled([...this.#pending]);
  }

  nextAt(name: string, expression: string): number | undefined {
    return this.#entries.get(cronKey(name, expression))?.nextAt;
  }

  #arm(entry: ScheduledProcessManager, at: number): void {
    entry.nextAt = at;
    this.#timers.set(entry.key, new Date(at));
  }
}
