import type { Scenario } from "stelisjs/testing";
import { IspeciBiskvit, IzreziPlocice } from "../../../commands/commands.ts";
import { arabesqueVrstaId, clayId } from "../../../seedData.ts";
import type { State } from "../../../ui/studio/state.ts";
import { shapeRun } from "../../history.ts";

const serijaId = crypto.randomUUID();

export default {
  description: "cuts a shape run and uses its clay at the bisque firing",
  given: shapeRun(serijaId, 100),
  when: [
    IzreziPlocice.create({ serijaId }),
    IspeciBiskvit.create({ serijaId, ispravnih: 95, skartiranih: 5 }),
  ],
  expectUiState: {
    catalogue: {
      materijali: {
        [clayId]: {
          naStanju: 180,
          uUpotrebi: 0,
          rezervirano: { [serijaId]: undefined },
        },
      },
    },
    production: {
      izrade: { [serijaId]: { pecenje: { ispravnih: 95, skartiranih: 5 } } },
      biskvit: { [arabesqueVrstaId]: 95 },
    },
  },
} satisfies Scenario<State>;
