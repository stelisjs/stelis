import {
  BOT_AVATAR_IDS,
  defaultBotAvatar,
  type BotAvatarId,
} from "../core/bots/definitions/bot-avatars.js";
import type { SquishExpression, SquishShape } from "./squishmoji/catalog.js";
import type { SquishmojiProps } from "./squishmoji/squishmoji.js";

export type ChatSquishmoji = Pick<
  SquishmojiProps,
  "seed" | "shape" | "expression"
>;

const SEEDS: Record<BotAvatarId, string> = {
  "amazed-pebble": "amazed-pebble",
  "shy-ufo": "shy-ufo",
  "happy-octagon": "happy-octagon",
  "attentive-hexagon": "attentive-hexagon",
  "sad-pentagon": "sad-pentagon 4",
  "surprised-star": "surprised-star 2",
  "guilty-cloud": "guilty-cloud 2",
  "angry-ghost": "angry-ghost",
  "excited-flower": "excited-flower 3",
  "proud-square": "proud-square",
  "sleepy-alien": "sleepy-alien 4",
  "neutral-capsule": "neutral-capsule 2",
  "loving-monkey": "loving-monkey",
  "crazy-bot": "crazy-bot 3",
  "laughing-squircle": "laughing-squircle 3",
  "doubtful-mecha": "doubtful-mecha 2",
  "confused-cat": "confused-cat 2",
  "scared-circle": "scared-circle",
  "suspicious-drop": "suspicious-drop 3",
  "curious-lion": "curious-lion 2",
  "determined-triangle": "determined-triangle 3",
  "bored-circle": "bored-circle 2",
  "doubtful-bot": "doubtful-bot 6",
  "happy-alien": "happy-alien 7",
  "confused-cloud": "confused-cloud 17",
  "crazy-monkey": "crazy-monkey 11",
  "amazed-drop": "amazed-drop 3",
  "bored-ghost": "bored-ghost 13",
  "suspicious-star": "suspicious-star 23",
  "curious-pebble": "curious-pebble 14",
  "guilty-lion": "guilty-lion 26",
  "loving-triangle": "loving-triangle 50",
  "attentive-pentagon": "attentive-pentagon 22",
  "sad-mecha": "sad-mecha 14",
  "excited-cat": "excited-cat 24",
  "sleepy-squircle": "sleepy-squircle 78",
};

function parts(id: `${SquishExpression}-${SquishShape}`) {
  return id.split("-") as [SquishExpression, SquishShape];
}

export const CHAT_BOT_AVATARS = BOT_AVATAR_IDS.map((id) => {
  const [expression, shape] = parts(id);
  return {
    id,
    name: `${expression[0]!.toUpperCase()}${expression.slice(1)} ${shape}`,
    face: { seed: SEEDS[id], shape, expression } satisfies ChatSquishmoji,
  };
});

/** The face the chat shows for `bot`: its `avatar`, or else one its name picks. */
export function botAvatar(bot: string, avatar?: BotAvatarId): ChatSquishmoji {
  const id = avatar ?? defaultBotAvatar(bot);
  return CHAT_BOT_AVATARS.find((each) => each.id === id)!.face;
}
