import type { Scenario } from "stelisjs/testing";
import { WriteIssue } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { issue } from "../../projections/issueProjection.ts";

const issueNum = 1;

export default {
  description: "keeps what is written before the issue starts",
  given: [IssueCreated.create({ issueNum })],
  when: [
    WriteIssue.create({ issueNum, title: "Add a log", prompt: "" }),
    WriteIssue.create({
      issueNum,
      title: "Add a login page",
      prompt: "With email.",
    }),
  ],
  expectProjection: [
    issue(issueNum),
    {
      issues: {
        [issueNum]: {
          status: "new",
          title: "Add a login page",
          prompt: "With email.",
        },
      },
    },
  ],
} satisfies Scenario;
