import type { Scenario } from "stelisjs/testing";
import { OduzmiVjestinu } from "../../../commands/commands.ts";

export default {
  description: "refuses to take away a skill not known",
  when: [
    OduzmiVjestinu.create({ zaposlenik: "Mihael", vjestina: "glaziranje" }),
  ],
  rejected: "Mihael does not know glaziranje.",
} satisfies Scenario;
