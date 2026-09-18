/** Stable IDs stored in bot events. Keep existing IDs when adding artwork. */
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

/** Older bots get a stable fallback without changing their saved events. */
export function defaultBotAvatar(name: string): BotAvatarId {
  let hash = 0;
  for (const char of name) hash = (Math.imul(hash, 31) + char.codePointAt(0)!) >>> 0;
  // Keep the original fallback choices stable as the catalog grows.
  return BOT_AVATAR_IDS[hash % 20]!;
}
