import type { EventLog } from "../../eventsourcing/services/event-log.js";
import { parseCron, type CronSchedule } from "./cron-schedule.js";
import { CronTriggered } from "../../system/events/stelis-events.js";
import { processManagerTriggers, type RegisteredProcessManager } from "../definitions/reaction.js";
import { reason } from "../../../shared/reason.js";

const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;

interface ScheduledProcessManager {
  name: string;
  expression: string;
  schedule: CronSchedule;
  nextAt?: number;
  timer?: ReturnType<typeof setTimeout>;
}

export class CronScheduler {
  readonly #entries: ScheduledProcessManager[];
  readonly #log: EventLog;
  readonly #warn: (message: string) => void;
  readonly #pending = new Set<Promise<void>>();

  constructor(
    log: EventLog,
    processManagers: readonly RegisteredProcessManager[],
    warn: (message: string) => void,
  ) {
    this.#log = log;
    this.#warn = warn;
    this.#entries = processManagers.flatMap((def) =>
      processManagerTriggers(def).flatMap((trigger) =>
        trigger.kind === "cron"
          ? [
              {
                name: def.name,
                expression: trigger.expression,
                schedule: parseCron(trigger.expression),
              },
            ]
          : [],
      ),
    );
  }

  start(signal: AbortSignal): void {
    if (signal.aborted) {
      return;
    }
    signal.addEventListener(
      "abort",
      () => {
        for (const entry of this.#entries) {
          clearTimeout(entry.timer);
          entry.nextAt = undefined;
        }
      },
      { once: true },
    );
    for (const entry of this.#entries) {
      entry.nextAt = entry.schedule.next(new Date()).getTime();
      this.#arm(entry, signal);
    }
  }

  async drain(): Promise<void> {
    await Promise.allSettled([...this.#pending]);
  }

  nextAt(name: string, expression: string): number | undefined {
    return this.#entries.find((entry) => entry.name === name && entry.expression === expression)
      ?.nextAt;
  }

  #arm(entry: ScheduledProcessManager, signal: AbortSignal): void {
    if (signal.aborted || entry.nextAt === undefined) {
      return;
    }
    entry.timer = setTimeout(
      () => {
        if (signal.aborted || entry.nextAt === undefined) {
          return;
        }
        if (Date.now() < entry.nextAt) {
          this.#arm(entry, signal);
          return;
        }
        const scheduledAt = new Date(entry.nextAt).toISOString();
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
            if (signal.aborted) {
              return;
            }
            entry.nextAt = entry.schedule.next(new Date()).getTime();
            this.#arm(entry, signal);
          });
        this.#pending.add(pending);
      },
      Math.min(Math.max(0, entry.nextAt - Date.now()), MAX_TIMER_DELAY_MS),
    );
    (entry.timer as { unref?: () => void }).unref?.();
  }
}
