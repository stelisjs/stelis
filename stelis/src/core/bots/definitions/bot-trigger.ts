import { z } from "zod";
import {
  isEventDef,
  type EventDef,
} from "../../eventsourcing/definitions/event.js";

/** An event a bot made in the chat may set a trigger on, with how the bot finds what changed. */
export interface BotTriggerSpec {
  event: EventDef;
  description: string;
}

export const TRIGGER_TOOL_NAMES = [
  "listTriggers",
  "setTrigger",
  "removeTrigger",
] as const;
export type TriggerToolName = (typeof TRIGGER_TOOL_NAMES)[number];

export const DEFAULT_TRIGGER_QUIET_SECONDS = 30;
export const TRIGGER_MAX_WAIT_FACTOR = 10;
export const TRIGGER_FIRES_PER_HOUR = 10;

export const BotTriggerWhere = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
  .describe(
    'Values that top-level fields of the event\'s payload must equal, such as { table: "companies" }.',
  );

export const BotTriggerOn = z.union([
  z.strictObject({
    event: z
      .string()
      .min(1)
      .describe("The name of the event, as listTriggers gives it."),
    where: BotTriggerWhere.optional(),
  }),
  z.strictObject({
    schedule: z
      .string()
      .min(1)
      .describe(
        'A cron expression of five fields: minute hour day-of-month month day-of-week, such as "0 9 * * 1-5".',
      ),
  }),
]);
export type BotTriggerOn = z.infer<typeof BotTriggerOn>;

export const BotTriggerFields = {
  name: z
    .string()
    .trim()
    .min(1)
    .describe(
      "Tells your triggers apart. Setting a name again replaces that trigger.",
    ),
  on: BotTriggerOn,
  message: z
    .string()
    .trim()
    .min(1)
    .describe(
      "What the system message that starts your session says. The session that reads it may not be the one that sets it, so write it in full.",
    ),
  quiet: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      `Seconds an event trigger waits with no matching event before it fires; ${DEFAULT_TRIGGER_QUIET_SECONDS} by default.`,
    ),
};

export interface BotTrigger {
  name: string;
  on: BotTriggerOn;
  message: string;
  quiet?: number;
  paused?: true;
}

export function isEventTrigger(
  on: BotTriggerOn,
): on is Extract<BotTriggerOn, { event: string }> {
  return "event" in on;
}

export function triggerSummary(on: BotTriggerOn): string {
  if (!isEventTrigger(on)) {
    return on.schedule;
  }
  const where = Object.entries(on.where ?? {});
  return where.length === 0
    ? on.event
    : `${on.event} (${where.map(([key, value]) => `${key}: ${String(value)}`).join(", ")})`;
}

export function validateBotTriggers(
  label: string,
  triggers: unknown,
  events: readonly unknown[],
): void {
  if (!Array.isArray(triggers)) {
    throw new TypeError(`${label} botTriggers must be a list.`);
  }
  const seen = new Set<string>();
  for (const entry of triggers as Partial<BotTriggerSpec>[]) {
    if (!isEventDef(entry?.event)) {
      throw new TypeError(`${label} botTriggers entries need an event.`);
    }
    const { name } = entry.event;
    if (!events.includes(entry.event)) {
      throw new TypeError(
        `${label} bot trigger event "${name}" must be registered in its events.`,
      );
    }
    if (typeof entry.description !== "string" || !entry.description.trim()) {
      throw new TypeError(
        `${label} bot trigger event "${name}" needs a description.`,
      );
    }
    if (seen.has(name)) {
      throw new TypeError(`${label} lists bot trigger event "${name}" twice.`);
    }
    seen.add(name);
  }
}
