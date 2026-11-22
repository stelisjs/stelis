import type { Scenario } from "stelisjs/testing";
import { PomakniGodisnji } from "../../../commands/commands.ts";
import { GodisnjiOdobren } from "../../../events/events.ts";

const godisnjiId = crypto.randomUUID();

export default {
  description: "refuses to move godišnji onto that person's other godišnji",
  given: [
    GodisnjiOdobren.create({
      godisnjiId,
      zaposlenik: "Lorena",
      od: "2026-10-05",
      do: "2026-10-09",
    }),
    GodisnjiOdobren.create({
      godisnjiId: crypto.randomUUID(),
      zaposlenik: "Lorena",
      od: "2026-12-01",
      do: "2026-12-05",
    }),
  ],
  when: [
    PomakniGodisnji.create({ godisnjiId, od: "2026-11-28", do: "2026-12-02" }),
  ],
  rejected: "Lorena is already on godisnji then.",
} satisfies Scenario;
