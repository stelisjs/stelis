import type { Scenario } from "stelisjs/testing";
import { MarkIssueDone } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";

const issueNum = 1;

export default {
  description: "marks only a started issue done",
  given: [IssueCreated.create({ issueNum })],
  when: [MarkIssueDone.create({ issueNum })],
  rejected: /not started/,
} satisfies Scenario;
