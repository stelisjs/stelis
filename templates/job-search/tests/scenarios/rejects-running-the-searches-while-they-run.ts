import type { Scenario } from "stelisjs/testing";
import { RunSearches } from "../../commands/commands.ts";
import { saved, searching } from "../given.ts";

export default {
  description: "rejects running the searches while they run",
  given: [saved(1), ...searching],
  when: [RunSearches.create({})],
  rejected: "The searches are running.",
} satisfies Scenario;
