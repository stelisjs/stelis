import type { EventLog } from "../event-store/event-log.js";
import { parseCron, type CronSchedule } from "../runs/cron-schedule.js";
import { CronTriggered } from "../stelisEvents.js";
import { workflowTriggers, type WorkflowDef } from "./workflow.js";
import { reason } from "../client/http.js";

interface ScheduledWorkflow {
  name: string;
  expression: string;
  schedule: CronSchedule;
  nextAt?: number;
  timer?: ReturnType<typeof setTimeout>;
}

export class WorkflowScheduler {
  readonly #entries: ScheduledWorkflow[];
  readonly #log: EventLog;
  readonly #warn: (message: string) => void;
  readonly #pending = new Set<Promise<void>>();

  constructor(log: EventLog, workflows: readonly WorkflowDef[], warn: (message: string) => void) {
    this.#log = log;
    this.#warn = warn;
    this.#entries = workflows.flatMap((def) =>
      workflowTriggers(def).flatMap((trigger) =>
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
    if (signal.aborted) return;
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

  #arm(entry: ScheduledWorkflow, signal: AbortSignal): void {
    if (signal.aborted || entry.nextAt === undefined) return;
    // Node clamps delays larger than a signed 32-bit integer to one millisecond.
    entry.timer = setTimeout(
      () => {
        if (signal.aborted || entry.nextAt === undefined) return;
        if (Date.now() < entry.nextAt) {
          this.#arm(entry, signal);
          return;
        }
        const scheduledAt = new Date(entry.nextAt).toISOString();
        const pending = this.#log
          .append(
            CronTriggered.create({
              workflow: entry.name,
              expression: entry.expression,
              scheduledAt,
            }),
            { origin: "stelis" },
          )
          .then(
            () => {},
            (err: unknown) => {
              this.#warn(
                `Workflow "${entry.name}" could not record its scheduled trigger: ${reason(err)}`,
              );
            },
          )
          .finally(() => {
            this.#pending.delete(pending);
            if (signal.aborted) return;
            entry.nextAt = entry.schedule.next(new Date()).getTime();
            this.#arm(entry, signal);
          });
        this.#pending.add(pending);
      },
      Math.min(Math.max(0, entry.nextAt - Date.now()), 2 ** 31 - 1),
    );
    entry.timer.unref?.();
  }
}
