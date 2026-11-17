import type { Scenario } from "stelisjs/testing";
import { OtkaziGodisnji } from "../../../commands/commands.ts";

export default {
  description: "refuses to cancel godišnji it does not know",
  when: [OtkaziGodisnji.create({ godisnjiId: crypto.randomUUID() })],
  rejected: "Godisnji not found.",
} satisfies Scenario;
