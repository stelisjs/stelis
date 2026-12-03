export const BOT_AVATAR_IDS = [
  "amazed-pebble",
  "shy-ufo",
  "happy-octagon",
  "attentive-hexagon",
  "sad-pentagon",
  "surprised-star",
  "guilty-cloud",
  "angry-ghost",
  "excited-flower",
  "proud-square",
  "sleepy-alien",
  "neutral-capsule",
  "loving-monkey",
  "crazy-bot",
  "laughing-squircle",
  "doubtful-mecha",
  "confused-cat",
  "scared-circle",
  "suspicious-drop",
  "curious-lion",
  "determined-triangle",
  "bored-circle",
  "doubtful-bot",
  "happy-alien",
  "confused-cloud",
  "crazy-monkey",
  "amazed-drop",
  "bored-ghost",
  "suspicious-star",
  "curious-pebble",
  "guilty-lion",
  "loving-triangle",
  "attentive-pentagon",
  "sad-mecha",
  "excited-cat",
  "sleepy-squircle",
] as const;

export type BotAvatarId = (typeof BOT_AVATAR_IDS)[number];

export function randomBotAvatar(): BotAvatarId {
  return BOT_AVATAR_IDS[Math.floor(Math.random() * BOT_AVATAR_IDS.length)]!;
}

export function defaultBotAvatar(name: string): BotAvatarId {
  let hash = 0;
  for (const char of name) {
    hash = (Math.imul(hash, 31) + char.codePointAt(0)!) >>> 0;
  }
  return BOT_AVATAR_IDS[hash % BOT_AVATAR_IDS.length]!;
}
