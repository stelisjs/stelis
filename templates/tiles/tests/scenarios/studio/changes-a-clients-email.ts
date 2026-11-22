import type { Scenario } from "stelisjs/testing";
import { IzmijeniKlijenta } from "../../../commands/commands.ts";
import { KlijentRegistriran } from "../../../events/events.ts";
import { clients } from "../../../projections/clients.ts";
import { anna } from "../../history.ts";

const klijentId = crypto.randomUUID();

export default {
  description: "changes a client's email",
  given: [KlijentRegistriran.create({ klijentId, ...anna })],
  when: [IzmijeniKlijenta.create({ klijentId, email: "Anna@Keller.Studio" })],
  expectProjection: [
    clients,
    {
      klijenti: {
        [klijentId]: { ime: "Anna Keller", email: "anna@keller.studio" },
      },
    },
  ],
} satisfies Scenario;
