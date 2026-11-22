import type { Scenario } from "stelisjs/testing";
import { PomakniGodisnji } from "../../../commands/commands.ts";
import { GodisnjiOdobren } from "../../../events/events.ts";
import { employees } from "../../../projections/employees.ts";

const godisnjiId = crypto.randomUUID();

export default {
  description: "moves godišnji to new dates, past its own old span",
  given: [
    GodisnjiOdobren.create({
      godisnjiId,
      zaposlenik: "Lorena",
      od: "2026-10-05",
      do: "2026-11-04",
    }),
  ],
  when: [
    PomakniGodisnji.create({ godisnjiId, od: "2026-10-10", do: "2026-12-12" }),
  ],
  expectProjection: [
    employees,
    {
      godisnji: {
        [godisnjiId]: {
          godisnjiId,
          zaposlenik: "Lorena",
          od: "2026-10-10",
          do: "2026-12-12",
        },
      },
    },
  ],
} satisfies Scenario;
