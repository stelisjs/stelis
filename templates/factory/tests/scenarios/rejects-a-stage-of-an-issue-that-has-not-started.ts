import type { Scenario } from "stelisjs/testing";
import { Lint } from "../../commands/commands.ts";
import { written } from "../given.ts";

const issueNum = 1;

export default {
  description: "runs stages only of an issue that has started",
  given: written(issueNum),
  when: [Lint.create({ issueNum })],
  rejected: "Issue #1 has not started.",
} satisfies Scenario;
