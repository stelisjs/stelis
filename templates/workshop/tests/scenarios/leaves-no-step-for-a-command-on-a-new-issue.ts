import type { Scenario } from "stelisjs/testing";
import { RunProjectCommand } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { issue } from "../../projections/issueProjection.ts";

const issueNum = 1;

export default {
  description: "leaves no step for a command rejected on a new issue",
  given: [IssueCreated.create({ issueNum })],
  when: [RunProjectCommand.create({ issueNum, command: "pnpm lint" })],
  rejected: /not started/,
  expectProjection: [
    issue(issueNum),
    { issues: { [issueNum]: { steps: [] } } },
  ],
} satisfies Scenario;
