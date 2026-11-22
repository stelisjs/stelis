import type { Scenario } from "stelisjs/testing";
import {
  DodijeliVjestinu,
  OduzmiVjestinu,
} from "../../../commands/commands.ts";
import { employees } from "../../../projections/employees.ts";

export default {
  description: "learns a skill and loses another",
  when: [
    DodijeliVjestinu.create({ zaposlenik: "Lorena", vjestina: "oblikovanje" }),
    OduzmiVjestinu.create({ zaposlenik: "Lorena", vjestina: "glaziranje" }),
  ],
  expectProjection: [
    employees,
    {
      vjestine: {
        Lorena: ["oslikavanje", "oblikovanje"],
        Mihael: ["oblikovanje", "rezanje"],
      },
    },
  ],
} satisfies Scenario;
