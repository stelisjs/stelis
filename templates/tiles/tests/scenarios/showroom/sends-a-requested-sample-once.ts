import type { Scenario } from "stelisjs/testing";
import { PosaljiUzorak } from "../../../commands/commands.ts";
import { KlijentRegistriran, UzorakZatrazen } from "../../../events/events.ts";
import { arabesqueId } from "../../../seedData.ts";
import { anna, at } from "../../history.ts";

const klijentId = crypto.randomUUID();
const uzorakId = crypto.randomUUID();

export default {
  description: "sends a requested sample once",
  given: [
    KlijentRegistriran.create({ klijentId, ...anna }),
    UzorakZatrazen.create({
      uzorakId,
      klijentId,
      plocicaId: arabesqueId,
      timestamp: at,
    }),
  ],
  when: [
    PosaljiUzorak.create({ uzorakId }),
    PosaljiUzorak.create({ uzorakId }),
  ],
  rejected: "Uzorak has already been sent.",
} satisfies Scenario;
