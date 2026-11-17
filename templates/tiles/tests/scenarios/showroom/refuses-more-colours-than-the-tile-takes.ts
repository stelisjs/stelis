import type { Scenario } from "stelisjs/testing";
import { PosaljiUpit } from "../../../commands/commands.ts";
import { fishScaleId } from "../../../seedData.ts";
import { anna } from "../../history.ts";

const upitId = crypto.randomUUID();

export default {
  description: "refuses more colours than the tile takes",
  when: [
    PosaljiUpit.create({
      ...anna,
      upitId,
      plocicaId: fishScaleId,
      povrsinaM2: 1,
      boje: ["004", "012", "019", "023"],
      povrsina: "sjaj",
      poruka: "",
    }),
  ],
  rejected: "Fish scale takes at most 3 colours.",
} satisfies Scenario;
