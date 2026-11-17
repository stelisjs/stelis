import type { Scenario } from "stelisjs/testing";
import { PosaljiUpit } from "../../../commands/commands.ts";
import { fishScaleId } from "../../../seedData.ts";
import { anna } from "../../history.ts";

const upitId = crypto.randomUUID();

export default {
  description: "refuses a colour that is not on the chart",
  when: [
    PosaljiUpit.create({
      ...anna,
      upitId,
      plocicaId: fishScaleId,
      povrsinaM2: 1,
      boje: ["004", "029"],
      povrsina: "sjaj",
      poruka: "",
    }),
  ],
  rejected: "Colour 029 is not on the colour chart.",
} satisfies Scenario;
