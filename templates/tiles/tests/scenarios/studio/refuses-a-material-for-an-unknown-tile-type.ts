import type { Scenario } from "stelisjs/testing";
import { IzmijeniMaterijal } from "../../../commands/commands.ts";
import { clayId } from "../../../seedData.ts";

export default {
  description: "refuses a material use for a tile type it does not know",
  when: [
    IzmijeniMaterijal.create({
      materijalId: clayId,
      poKomadu: { [clayId]: 1 },
    }),
  ],
  rejected: "Vrsta not found.",
} satisfies Scenario;
