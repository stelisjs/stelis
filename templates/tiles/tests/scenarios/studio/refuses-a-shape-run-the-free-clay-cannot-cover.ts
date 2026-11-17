import type { Scenario } from "stelisjs/testing";
import { ZapocniIzradu } from "../../../commands/commands.ts";
import { arabesqueVrstaId } from "../../../seedData.ts";

export default {
  description: "refuses a shape run the clay left free by another cannot cover",
  when: [
    ZapocniIzradu.create({ vrstaId: arabesqueVrstaId, komada: 300 }),
    ZapocniIzradu.create({ vrstaId: arabesqueVrstaId, komada: 150 }),
  ],
  rejected: "Glina za kameninu: 30 kg short.",
} satisfies Scenario;
