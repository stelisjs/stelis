import type { Scenario } from "stelisjs/testing";
import { PosaljiUpit } from "../../../commands/commands.ts";
import { fishScaleId } from "../../../seedData.ts";
import { anna } from "../../history.ts";

const upitId = crypto.randomUUID();

export default {
  description: "refuses a colour chosen twice",
  when: [
    PosaljiUpit.create({
      ...anna,
      upitId,
      plocicaId: fishScaleId,
      povrsinaM2: 1,
      boje: ["004", "004"],
      povrsina: "sjaj",
      poruka: "",
    }),
  ],
  rejected: "Each colour can be chosen only once.",
} satisfies Scenario;
