import type { z } from "zod";
import {
  inspectInputSchema,
  type JsonSchema,
} from "../../runs/services/schema-inspection.js";
import { parseCron } from "../../runs/services/cron-schedule.js";
import type { Emit } from "../../runs/definitions/reaction.js";
import {
  BotTriggerRemoved,
  BotTriggerSet,
} from "../../system/events/stelis-events.js";
import type { SetBotTrigger } from "../../system/commands/stelis-commands.js";
import { reason } from "../../../shared/reason.js";
import {
  isEventTrigger,
  type BotTrigger,
  type BotTriggerSpec,
} from "../definitions/bot-trigger.js";
import { BotTriggerRefused } from "../errors/bot-errors.js";

export interface BotTriggerEventView {
  event: string;
  description: string;
  fields: Record<string, JsonSchema>;
}

export function triggerEventView(spec: BotTriggerSpec): BotTriggerEventView {
  return {
    event: spec.event.name,
    description: spec.description,
    fields: fieldsOf(spec),
  };
}

function fieldsOf(spec: BotTriggerSpec): Record<string, JsonSchema> {
  const { properties } = inspectInputSchema(spec.event.schema).schema;
  return (properties ?? {}) as Record<string, JsonSchema>;
}

function eventList(events: readonly BotTriggerSpec[]): string {
  return events.length === 0
    ? "You may use no event, only a schedule."
    : `The events you may use are: ${events.map((spec) => spec.event.name).join(", ")}; or set a schedule.`;
}

export async function setBotTrigger(
  bot: string,
  events: readonly BotTriggerSpec[],
  input: z.output<typeof SetBotTrigger.schema>,
  emit: Emit,
): Promise<void> {
  const { name, on, message, quiet } = input;
  if (isEventTrigger(on)) {
    const spec = events.find((each) => each.event.name === on.event);
    if (spec === undefined) {
      throw new BotTriggerRefused(
        `You may not set a trigger on "${on.event}". ${eventList(events)}`,
      );
    }
    const fields = Object.keys(fieldsOf(spec));
    const missing = Object.keys(on.where ?? {}).find(
      (field) => !fields.includes(field),
    );
    if (missing !== undefined) {
      throw new BotTriggerRefused(
        `"${on.event}" has no field "${missing}". Its fields are: ${fields.join(", ")}.`,
      );
    }
    await emit(
      BotTriggerSet.create({
        bot,
        name,
        on,
        message,
        ...(quiet === undefined ? {} : { quiet }),
      }),
    );
    return;
  }
  try {
    parseCron(on.schedule).next(new Date());
  } catch (error) {
    throw new BotTriggerRefused(
      `"${on.schedule}" is not a schedule: ${reason(error)} Send a cron expression of five fields, minute hour day-of-month month day-of-week, such as "0 9 * * 1-5".`,
    );
  }
  await emit(BotTriggerSet.create({ bot, name, on, message }));
}

export async function removeBotTrigger(
  bot: string,
  name: string,
  triggers: readonly BotTrigger[],
  emit: Emit,
): Promise<void> {
  if (!triggers.some((trigger) => trigger.name === name)) {
    throw new BotTriggerRefused(
      triggers.length === 0
        ? `There is no trigger "${name}"; none is set.`
        : `There is no trigger "${name}". The triggers are: ${triggers.map((trigger) => trigger.name).join(", ")}.`,
    );
  }
  await emit(BotTriggerRemoved.create({ bot, name }));
}
