import type { Envelope } from "../../eventsourcing/definitions/event.js";
import { projection } from "../../eventsourcing/definitions/projection.js";
import {
  BotTriggerPaused,
  BotTriggerRemoved,
  BotTriggerSet,
} from "../../system/events/stelis-events.js";
import type { BotTrigger } from "../definitions/bot-trigger.js";

export const BOT_TRIGGER_EVENTS = [
  BotTriggerSet,
  BotTriggerRemoved,
  BotTriggerPaused,
];

export function reduceBotTriggers(
  triggers: readonly BotTrigger[],
  event: Envelope,
): readonly BotTrigger[] {
  if (BotTriggerSet.is(event)) {
    const { bot: _, ...trigger } = event.payload;
    const index = triggers.findIndex(({ name }) => name === trigger.name);
    return index === -1
      ? [...triggers, trigger]
      : triggers.map((each, at) => (at === index ? trigger : each));
  }
  if (BotTriggerRemoved.is(event)) {
    return triggers.filter(({ name }) => name !== event.payload.name);
  }
  if (BotTriggerPaused.is(event)) {
    return triggers.map((each) =>
      each.name === event.payload.name ? { ...each, paused: true } : each,
    );
  }
  return triggers;
}

/** Each bot's triggers, by bot id. */
export const botTriggerProjection = projection(BOT_TRIGGER_EVENTS, {
  initial: (): Record<string, readonly BotTrigger[]> => ({}),
  reduce: (state, event) => {
    const { bot } = event.payload as { bot: string };
    const triggers = reduceBotTriggers(state[bot] ?? [], event);
    return triggers === state[bot] ? state : { ...state, [bot]: triggers };
  },
});
