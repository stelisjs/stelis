import { CronTriggered } from "../stelisEvents.js";
import { parseCron } from "../runs/cron-schedule.js";

export interface CronTrigger {
  readonly kind: "cron";
  readonly name: typeof CronTriggered.name;
  readonly schema: typeof CronTriggered.schema;
  readonly expression: string;
}

export function cron(expression: string): CronTrigger {
  parseCron(expression).next(new Date());
  return Object.freeze({
    kind: "cron",
    name: CronTriggered.name,
    schema: CronTriggered.schema,
    expression,
  });
}
