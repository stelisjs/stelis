import type { Scenario } from "stelisjs/testing";
import { RunIssueSession } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";

const issueNum = 1;

export default {
  description: "starts a session only on a started issue",
  given: [IssueCreated.create({ issueNum })],
  when: [RunIssueSession.create({ issueNum })],
  rejected: /not started/,
} satisfies Scenario;
