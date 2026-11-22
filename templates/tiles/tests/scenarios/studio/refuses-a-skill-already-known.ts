import type { Scenario } from "stelisjs/testing";
import { DodijeliVjestinu } from "../../../commands/commands.ts";

export default {
  description: "refuses a skill already known",
  when: [
    DodijeliVjestinu.create({ zaposlenik: "Mihael", vjestina: "rezanje" }),
  ],
  rejected: "Mihael already knows rezanje.",
} satisfies Scenario;
