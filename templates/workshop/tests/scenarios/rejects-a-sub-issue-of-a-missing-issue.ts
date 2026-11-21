import type { Scenario } from "stelisjs/testing";
import { CreateIssue } from "../../commands/commands.ts";

export default {
  description: "rejects a sub-issue of an issue that does not exist",
  when: [CreateIssue.create({ dependencyOf: 9 })],
  rejected: "There is no issue #9.",
} satisfies Scenario;
