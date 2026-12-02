import type { Scenario } from "stelisjs/testing";
import { RunSearches } from "../../commands/commands.ts";
import { saved } from "../given.ts";

export default {
  description: "rejects running the searches when none is active",
  given: [saved(1, false)],
  when: [RunSearches.create({})],
  rejected: "There is no active search.",
} satisfies Scenario;
