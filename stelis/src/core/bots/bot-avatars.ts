export const BOT_AVATAR_IDS = [
  "orbit",
  "sprout",
  "spark",
  "pixel",
  "luna",
  "coral",
  "bolt",
  "echo",
  "mint",
  "nova",
  "pebble",
  "comet",
  "fern",
  "ripple",
  "sunny",
  "plum",
  "cosmo",
  "ember",
  "cloud",
  "cobalt",
  "sage-sweater",
  "blue-shirt",
  "rose-blouse",
  "amber-sweater",
  "lilac-turtleneck",
  "navy-polo",
  "cream-cardigan",
  "terracotta-shirt",
  "mint-hoodie",
  "slate-sweater",
  "peach-blouse",
  "olive-shirt",
  "nurse",
  "business",
  "athlete",
  "writer",
] as const;

export type BotAvatarId = (typeof BOT_AVATAR_IDS)[number];

export function randomBotAvatar(): BotAvatarId {
  return BOT_AVATAR_IDS[Math.floor(Math.random() * BOT_AVATAR_IDS.length)]!;
}

const ORIGINAL_AVATAR_COUNT = 20;

export function defaultBotAvatar(name: string): BotAvatarId {
  let hash = 0;
  for (const char of name) {
    hash = (Math.imul(hash, 31) + char.codePointAt(0)!) >>> 0;
  }
  return BOT_AVATAR_IDS[hash % ORIGINAL_AVATAR_COUNT]!;
}
