import type { Scenario } from "stelisjs/testing";
import { PosaljiUpit, SpremiUpit } from "../../../commands/commands.ts";
import { sales } from "../../../projections/sales.ts";
import { ovalId } from "../../../seedData.ts";
import { anna } from "../../history.ts";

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
const sent = PosaljiUpit.create({
  ...anna,
  upitId,
  plocicaId: ovalId,
  povrsinaM2: 3,
  boje: ["004"],
  povrsina: "sjaj",
  adresa: "Ilica 1",
  poruka: "",
});

export default {
  description: "keeps no draft of an order already sent",
  when: [SpremiUpit.create(filled), sent, SpremiUpit.create(draft)],
  expectProjection: [sales, { nacrti: { [upitId]: undefined } }],
} satisfies Scenario;
