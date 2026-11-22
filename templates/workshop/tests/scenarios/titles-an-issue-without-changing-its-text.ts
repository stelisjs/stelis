import type { Scenario } from "stelisjs/testing";
import { WriteIssueTitle } from "../../commands/commands.ts";
import { IssueCreated, IssueWritten } from "../../events/events.ts";
import { issue } from "../../projections/issueProjection.ts";

const issueNum = 1;

export default {
  description: "titles an issue without changing its text",
  given: [
    IssueCreated.create({ issueNum }),
    IssueWritten.create({ issueNum, prompt: "With email." }),
  ],
  when: [WriteIssueTitle.create({ issueNum, title: "Add a login page" })],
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
