import type { Scenario } from "stelisjs/testing";
import { IzmijeniKlijenta } from "../../../commands/commands.ts";
import { KlijentRegistriran } from "../../../events/events.ts";
import { anna } from "../../history.ts";

const ben = crypto.randomUUID();

export default {
  description: "refuses an email another client uses",
  given: [
    KlijentRegistriran.create({ klijentId: crypto.randomUUID(), ...anna }),
    KlijentRegistriran.create({
      klijentId: ben,
      ime: "Ben Ito",
      email: "ben@example.com",
    }),
  ],
  when: [IzmijeniKlijenta.create({ klijentId: ben, email: anna.email })],
  rejected: "Another klijent already uses this email address.",
} satisfies Scenario;
