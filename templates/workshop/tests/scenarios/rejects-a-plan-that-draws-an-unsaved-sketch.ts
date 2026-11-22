import type { Scenario } from "stelisjs/testing";
import { UpsertPlan } from "../../commands/commands.ts";
import { IssueCreated, IssueStarted } from "../../events/events.ts";
import { workshop } from "../../project.config.ts";
import { outlineOf } from "../../workflows.ts";

const issueNum = 1;
const planned = workshop.workflows.find(
  ({ id }) => id === "plan-implement-review",
)!;

export default {
  description: "rejects a plan that draws a sketch it has not saved",
  given: [
    IssueCreated.create({ issueNum }),
    IssueStarted.create({
      issueNum,
      prompt: "Show the log",
      title: "The log",
      claude: {},
      workflow: outlineOf(planned),
    }),
  ],
  when: [
    UpsertPlan.create({
      issueNum,
      plan: "1. Add the page\n\n```excalidraw\nflow\n```",
    }),
  ],
  rejected: 'The markdown draws sketches that are not saved: "flow".',
} satisfies Scenario;
