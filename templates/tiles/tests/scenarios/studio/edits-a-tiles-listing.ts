import type { Scenario } from "stelisjs/testing";
import { IzmijeniPlocicu } from "../../../commands/commands.ts";
import { catalogue } from "../../../projections/catalogue.ts";
import { arabesqueId } from "../../../seedData.ts";

export default {
  description: "edits a tile's listing",
  when: [
    IzmijeniPlocicu.create({
      plocicaId: arabesqueId,
      cijene: [{ brojBoja: 1, cijenaPoM2: 320 }],
    }),
  ],
  expectProjection: [
    catalogue,
    {
      plocice: {
        [arabesqueId]: {
          cijene: [{ brojBoja: 1, cijenaPoM2: 320 }],
          dimenzije: "14,5 × 14,5 cm, debljina 0,8 cm",
          povucena: false,
        },
      },
    },
  ],
} satisfies Scenario;
