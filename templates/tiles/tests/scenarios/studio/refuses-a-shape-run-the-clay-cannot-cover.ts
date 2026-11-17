import type { Scenario } from "stelisjs/testing";
import { ZapocniIzradu } from "../../../commands/commands.ts";
import { arabesqueVrstaId } from "../../../seedData.ts";

export default {
  description: "refuses a shape run the clay cannot cover",
  when: [ZapocniIzradu.create({ vrstaId: arabesqueVrstaId, komada: 500 })],
  rejected: "Glina za kameninu: 60 kg short.",
} satisfies Scenario;
