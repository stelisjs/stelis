import type { Scenario } from "stelisjs/testing";
import { SpremiUpit } from "../../../commands/commands.ts";
import { sales } from "../../../projections/sales.ts";
import { ovalId } from "../../../seedData.ts";

const upitId = crypto.randomUUID();
const draft = {
  upitId,
  boje: ["004"],
  povrsina: "sjaj" as const,
  posebnaBoja: "",
  povrsinaM2: 0,
  dostava: "kurir" as const,
  adresa: "",
  uzorak: false,
  ime: "",
  email: "",
  poruka: "",
};
const filled = {
  ...draft,
  plocicaId: ovalId,
  povrsinaM2: 3,
  adresa: "Ilica 1",
};
export default {
  description: "keeps a half-filled order under its id",
  when: [SpremiUpit.create(draft), SpremiUpit.create(filled)],
  expectProjection: [
    sales,
    {
      nacrti: {
        [upitId]: { plocicaId: ovalId, povrsinaM2: 3, adresa: "Ilica 1" },
      },
    },
  ],
} satisfies Scenario;
