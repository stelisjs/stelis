import type { Scenario } from "stelisjs/testing";
import { ZapocniIzradu } from "../../../commands/commands.ts";
import { catalogue } from "../../../projections/catalogue.ts";
import { arabesqueVrstaId, clayId } from "../../../seedData.ts";

export default {
  description: "reserves clay for a shape run",
  when: [ZapocniIzradu.create({ vrstaId: arabesqueVrstaId, komada: 100 })],
  expectProjection: [
    catalogue,
    { materijali: { [clayId]: { naStanju: 240, uUpotrebi: 60 } } },
  ],
} satisfies Scenario;
