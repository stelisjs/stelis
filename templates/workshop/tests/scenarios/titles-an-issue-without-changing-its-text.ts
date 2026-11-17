import type { Scenario } from "stelisjs/testing";
import { WriteIssueTitle } from "../../commands/commands.ts";
import { IssueCreated, IssueWritten } from "../../events/events.ts";
import { issues } from "../../projections/issuesProjection.ts";

const issueNum = 1;

export default {
  description: "titles an issue without changing its text",
  given: [
    IssueCreated.create({ issueNum }),
    IssueWritten.create({ issueNum, prompt: "With email." }),
  ],
  when: [WriteIssueTitle.create({ issueNum, title: "Add a login page" })],
  expectProjection: [
    issues,
    { issues: { [issueNum]: { status: "new", title: "Add a login page", prompt: "With email." } } },
  ],
} satisfies Scenario;
