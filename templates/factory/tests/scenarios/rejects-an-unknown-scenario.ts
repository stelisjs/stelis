import type { Scenario } from "stelisjs/testing";
import { StartIssue } from "../../commands/commands.ts";
import { IssueCreated, IssueWritten } from "../../events/events.ts";
import { issues } from "../../projections/issues.ts";

const issueNum = 1;

export default {
  description: "starts an issue only with a scenario the config lists",
  given: [
    IssueCreated.create({ issueNum }),
    IssueWritten.create({ issueNum, title: "Add a log" }),
  ],
  when: [StartIssue.create({ issueNum, scenario: "nope" })],
  rejected: 'There is no scenario "nope".',
  expectProjection: [
    issues,
    { issues: { [issueNum]: { stages: [], steps: [] } } },
  ],
} satisfies Scenario;
