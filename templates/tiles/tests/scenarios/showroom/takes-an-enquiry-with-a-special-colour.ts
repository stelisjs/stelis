import type { Scenario } from "stelisjs/testing";
import { PosaljiUpit } from "../../../commands/commands.ts";
import { sales } from "../../../projections/sales.ts";
import { fishScaleId } from "../../../seedData.ts";
import { anna } from "../../history.ts";

const upitId = crypto.randomUUID();

export default {
  description:
    "takes an enquiry with as many colours as the tile takes and a special colour",
  when: [
    PosaljiUpit.create({
      ...anna,
      upitId,
      plocicaId: fishScaleId,
      povrsinaM2: 1,
      boje: ["004", "012", "019"],
      povrsina: "sjaj",
      posebnaBoja: "a touch warmer than 019",
      poruka: "",
    }),
  ],
  expectProjection: [
    sales,
    {
      upiti: {
        [upitId]: {
          boje: ["004", "012", "019"],
          posebnaBoja: "a touch warmer than 019",
        },
      },
    },
  ],
} satisfies Scenario;
