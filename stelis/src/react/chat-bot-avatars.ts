import type { BotAvatarId } from "../core/bots/definitions/bot-avatars.js";

export const CHAT_BOT_AVATARS = [
  {
    id: "orbit",
    name: "Cook",
    src: new URL("./avatars/cook.svg", import.meta.url).href,
  },
  {
    id: "sprout",
    name: "Programmer",
    src: new URL("./avatars/programmer.svg", import.meta.url).href,
  },
  {
    id: "spark",
    name: "Doctor",
    src: new URL("./avatars/doctor.svg", import.meta.url).href,
  },
  {
    id: "pixel",
    name: "Scientist",
    src: new URL("./avatars/scientist.svg", import.meta.url).href,
  },
  {
    id: "luna",
    name: "Gardener",
    src: new URL("./avatars/gardener.svg", import.meta.url).href,
  },
  {
    id: "coral",
    name: "Artist",
    src: new URL("./avatars/artist.svg", import.meta.url).href,
  },
  {
    id: "bolt",
    name: "Teacher",
    src: new URL("./avatars/teacher.svg", import.meta.url).href,
  },
  {
    id: "echo",
    name: "Architect",
    src: new URL("./avatars/architect.svg", import.meta.url).href,
  },
  {
    id: "mint",
    name: "Musician",
    src: new URL("./avatars/musician.svg", import.meta.url).href,
  },
  {
    id: "nova",
    name: "Photographer",
    src: new URL("./avatars/photographer.svg", import.meta.url).href,
  },
  {
    id: "pebble",
    name: "Pilot",
    src: new URL("./avatars/pilot.svg", import.meta.url).href,
  },
  {
    id: "comet",
    name: "Firefighter",
    src: new URL("./avatars/firefighter.svg", import.meta.url).href,
  },
  {
    id: "fern",
    name: "Carpenter",
    src: new URL("./avatars/carpenter.svg", import.meta.url).href,
  },
  {
    id: "ripple",
    name: "Mechanic",
    src: new URL("./avatars/mechanic.svg", import.meta.url).href,
  },
  {
    id: "sunny",
    name: "Librarian",
    src: new URL("./avatars/librarian.svg", import.meta.url).href,
  },
  {
    id: "plum",
    name: "Barista",
    src: new URL("./avatars/barista.svg", import.meta.url).href,
  },
  {
    id: "cosmo",
    name: "Detective",
    src: new URL("./avatars/detective.svg", import.meta.url).href,
  },
  {
    id: "ember",
    name: "Astronaut",
    src: new URL("./avatars/astronaut.svg", import.meta.url).href,
  },
  {
    id: "cloud",
    name: "Baker",
    src: new URL("./avatars/baker.svg", import.meta.url).href,
  },
  {
    id: "cobalt",
    name: "Sailor",
    src: new URL("./avatars/sailor.svg", import.meta.url).href,
  },
  {
    id: "sage-sweater",
    name: "Sage sweater",
    src: new URL("./avatars/sage-sweater.svg", import.meta.url).href,
  },
  {
    id: "blue-shirt",
    name: "Blue shirt",
    src: new URL("./avatars/blue-shirt.svg", import.meta.url).href,
  },
  {
    id: "rose-blouse",
    name: "Rose blouse",
    src: new URL("./avatars/rose-blouse.svg", import.meta.url).href,
  },
  {
    id: "amber-sweater",
    name: "Amber sweater",
    src: new URL("./avatars/amber-sweater.svg", import.meta.url).href,
  },
  {
    id: "lilac-turtleneck",
    name: "Lilac turtleneck",
    src: new URL("./avatars/lilac-turtleneck.svg", import.meta.url).href,
  },
  {
    id: "navy-polo",
    name: "Navy polo",
    src: new URL("./avatars/navy-polo.svg", import.meta.url).href,
  },
  {
    id: "cream-cardigan",
    name: "Cream cardigan",
    src: new URL("./avatars/cream-cardigan.svg", import.meta.url).href,
  },
  {
    id: "terracotta-shirt",
    name: "Terracotta shirt",
    src: new URL("./avatars/terracotta-shirt.svg", import.meta.url).href,
  },
  {
    id: "mint-hoodie",
    name: "Mint hoodie",
    src: new URL("./avatars/mint-hoodie.svg", import.meta.url).href,
  },
  {
    id: "slate-sweater",
    name: "Slate sweater",
    src: new URL("./avatars/slate-sweater.svg", import.meta.url).href,
  },
  {
    id: "peach-blouse",
    name: "Peach blouse",
    src: new URL("./avatars/peach-blouse.svg", import.meta.url).href,
  },
  {
    id: "olive-shirt",
    name: "Olive shirt",
    src: new URL("./avatars/olive-shirt.svg", import.meta.url).href,
  },
  {
    id: "nurse",
    name: "Nurse",
    src: new URL("./avatars/nurse.svg", import.meta.url).href,
  },
  {
    id: "business",
    name: "Business",
    src: new URL("./avatars/business.svg", import.meta.url).href,
  },
  {
    id: "athlete",
    name: "Athlete",
    src: new URL("./avatars/athlete.svg", import.meta.url).href,
  },
  {
    id: "writer",
    name: "Writer",
    src: new URL("./avatars/writer.svg", import.meta.url).href,
  },
] satisfies { id: BotAvatarId; name: string; src: string }[];

export function botAvatarUrl(id: BotAvatarId): string {
  return CHAT_BOT_AVATARS.find((avatar) => avatar.id === id)!.src;
}
