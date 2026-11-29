import type { Subscription } from "../../system/events/stelis-events.js";
import type { BotDef } from "./bot.js";

export interface ChannelSpec {
  id: string;
  name: string;
  bots: readonly { bot: BotDef | string; notify: Subscription["notify"] }[];
}

export interface ChannelDef {
  readonly id: string;
  readonly name: string;
  readonly bots: readonly Subscription[];
}

export function defineChannel(spec: ChannelSpec): ChannelDef {
  if (typeof spec.id !== "string" || spec.id.trim().length === 0) {
    throw new TypeError("A channel needs a non-empty ID.");
  }
  if (typeof spec.name !== "string" || spec.name.trim().length === 0) {
    throw new TypeError(`Channel "${spec.id}" needs a non-empty name.`);
  }
  const bots = spec.bots.map(({ bot, notify }) => {
    if (notify !== "all" && notify !== "mentions") {
      throw new TypeError(
        `Channel "${spec.id}" subscribes a bot with notify "${String(notify)}"; use "all" or "mentions".`,
      );
    }
    return { bot: typeof bot === "string" ? bot : bot.id, notify };
  });
  const ids = bots.map(({ bot }) => bot);
  const twice = ids.find((id, index) => ids.indexOf(id) !== index);
  if (twice !== undefined) {
    throw new TypeError(
      `Channel "${spec.id}" subscribes bot "${twice}" twice.`,
    );
  }
  return { id: spec.id, name: spec.name, bots };
}

export function isChannelDef(value: unknown): value is ChannelDef {
  const def = value as ChannelDef | undefined;
  return (
    typeof def?.id === "string" &&
    typeof def.name === "string" &&
    Array.isArray(def.bots)
  );
}
