import type { Scenario } from "stelisjs/testing";
import {
  IzmijeniMaterijal,
  ZaprimiZalihu,
} from "../../../commands/commands.ts";
import { catalogue } from "../../../projections/catalogue.ts";
import { clayId, ovalVrstaId } from "../../../seedData.ts";

export default {
  description: "adds a delivery to stock and keeps it through a material edit",
  when: [
    ZaprimiZalihu.create({ materijalId: clayId, kolicina: 22.5 }),
    IzmijeniMaterijal.create({
      materijalId: clayId,
      poKomadu: { [ovalVrstaId]: 0.4 },
    }),
  ],
  expectProjection: [
    catalogue,
    {
      materijali: {
        [clayId]: {
          naziv: "Glina za kameninu",
          naStanju: 262.5,
          uUpotrebi: 0,
          poKomadu: { [ovalVrstaId]: 0.4 },
        },
      },
    },
  ],
} satisfies Scenario;
