import type { Scenario } from "stelisjs/testing";
import { PosaljiUpit } from "../../../commands/commands.ts";
import { KlijentRegistriran } from "../../../events/events.ts";
import { sales } from "../../../projections/sales.ts";
import { ovalId } from "../../../seedData.ts";
import { anna } from "../../history.ts";

const klijentId = crypto.randomUUID();
const upitId = crypto.randomUUID();

export default {
  description:
    "registers a client once and files their next enquiry under them",
  given: [KlijentRegistriran.create({ klijentId, ...anna })],
  when: [
    PosaljiUpit.create({
      ...anna,
      upitId,
      plocicaId: ovalId,
      povrsinaM2: 2,
      boje: ["004"],
      povrsina: "sjaj",
      poruka: "",
    }),
  ],
  expectProjection: [sales, { upiti: { [upitId]: { klijentId } } }],
} satisfies Scenario;
