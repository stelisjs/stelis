import type { Scenario } from "stelisjs/testing";
import { PosaljiUpit } from "../../../commands/commands.ts";
import { ovalId } from "../../../seedData.ts";
import { anna } from "../../history.ts";

const enquiry = {
  ...anna,
  upitId: crypto.randomUUID(),
  plocicaId: ovalId,
  povrsinaM2: 2,
  boje: ["004"],
  povrsina: "sjaj" as const,
};

export default {
  description: "takes an enquiry once",
  when: [
    PosaljiUpit.create({ ...enquiry, poruka: "" }),
    PosaljiUpit.create({ ...enquiry, poruka: "Još jednom" }),
  ],
  rejected: "Upit has already been sent.",
} satisfies Scenario;
