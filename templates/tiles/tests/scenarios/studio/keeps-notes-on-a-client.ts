import type { Scenario } from "stelisjs/testing";
import { DodajBiljesku } from "../../../commands/commands.ts";
import { KlijentRegistriran } from "../../../events/events.ts";
import type { State } from "../../../ui/studio/state.ts";
import { Navigate } from "../../../ui/studio/ui.ts";

const customerId = crypto.randomUUID();

export default {
  description: "keeps notes on a client",
  given: [
    KlijentRegistriran.create({
      klijentId: customerId,
      ime: "Anna Keller",
      email: "anna@example.com",
    }),
  ],
  when: [
    Navigate.create({ location: { view: "clients", customerId } }),
    DodajBiljesku.create({
      klijentId: customerId,
      tekst: "Prefers matte glazes.",
    }),
  ],
  expectUiState: {
    clients: {
      biljeske: [{ klijentId: customerId, tekst: "Prefers matte glazes." }],
    },
  },
} satisfies Scenario<State>;
