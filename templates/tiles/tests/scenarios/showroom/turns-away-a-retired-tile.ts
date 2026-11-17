import type { Scenario } from "stelisjs/testing";
import { PosaljiUpit } from "../../../commands/commands.ts";
import { PlocicaPovucena } from "../../../events/events.ts";
import { arabesqueId } from "../../../seedData.ts";
import { anna } from "../../history.ts";

const upitId = crypto.randomUUID();

export default {
  description: "turns away a retired tile",
  given: [PlocicaPovucena.create({ plocicaId: arabesqueId })],
  when: [
    PosaljiUpit.create({
      ...anna,
      upitId,
      plocicaId: arabesqueId,
      povrsinaM2: 1,
      boje: ["004"],
      povrsina: "sjaj",
      poruka: "",
    }),
  ],
  rejected: "Plocica is not in the catalogue.",
} satisfies Scenario;
