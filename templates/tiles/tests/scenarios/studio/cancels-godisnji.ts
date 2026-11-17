import type { Scenario } from "stelisjs/testing";
import { OtkaziGodisnji } from "../../../commands/commands.ts";
import { GodisnjiOdobren } from "../../../events/events.ts";
import { employees } from "../../../projections/employees.ts";

const godisnjiId = crypto.randomUUID();

export default {
  description: "cancels godišnji",
  given: [
    GodisnjiOdobren.create({
      godisnjiId,
      zaposlenik: "Lorena",
      od: "2026-10-07",
      do: "2026-10-09",
    }),
  ],
  when: [OtkaziGodisnji.create({ godisnjiId })],
  expectProjection: [employees, { godisnji: { [godisnjiId]: undefined } }],
} satisfies Scenario;
