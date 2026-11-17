import type { Scenario } from "stelisjs/testing";
import { RunStage } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";

const issueNum = 1;

export default {
  description: "merges only a started issue",
  given: [IssueCreated.create({ issueNum })],
  when: [RunStage.create({ issueNum, stage: "merge" })],
  rejected: /not started/,
} satisfies Scenario;
