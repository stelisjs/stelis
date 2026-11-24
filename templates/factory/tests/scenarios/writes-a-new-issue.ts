import type { Scenario } from "stelisjs/testing";
import { WriteIssue } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { issues } from "../../projections/issues.ts";

const issueNum = 1;

export default {
  description: "writes the title and the text of an issue that has not started",
  given: [IssueCreated.create({ issueNum })],
  when: [
    WriteIssue.create({ issueNum, title: "Add a log" }),
    WriteIssue.create({ issueNum, prompt: "Log every request." }),
  ],
  expectProjection: [
    issues,
    {
      issues: {
        [issueNum]: { title: "Add a log", prompt: "Log every request." },
      },
    },
  ],
} satisfies Scenario;
