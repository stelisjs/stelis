import type { Scenario } from "stelisjs/testing";
import { DodijeliVjestinu } from "../../../commands/commands.ts";
import type { State } from "../../../ui/studio/state.ts";
import { Navigate } from "../../../ui/studio/ui.ts";

export default {
  description: "teaches an employee a skill",
  when: [
    Navigate.create({ location: { view: "settings", section: "employees" } }),
    DodijeliVjestinu.create({ zaposlenik: "Lorena", vjestina: "oblikovanje" }),
  ],
  expectUiState: {
    zaposlenici: {
      vjestine: { Lorena: ["glaziranje", "oslikavanje", "oblikovanje"] },
    },
  },
} satisfies Scenario<State>;
