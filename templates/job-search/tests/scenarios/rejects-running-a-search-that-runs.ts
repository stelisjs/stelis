import type { Scenario } from "stelisjs/testing";
import { RunSearch } from "../../commands/commands.ts";
import { SearchRunStarted } from "../../events/events.ts";
import { saved } from "../given.ts";

export default {
  description: "rejects running a search while it runs",
  given: [...saved(1), SearchRunStarted.create({ searchNum: 1 })],
  when: [RunSearch.create({ searchNum: 1 })],
  rejected: "Search #1 is running.",
} satisfies Scenario;
