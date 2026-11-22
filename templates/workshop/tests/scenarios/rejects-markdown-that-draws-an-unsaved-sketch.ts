import type { Scenario } from "stelisjs/testing";
import { UpsertMarkdown } from "../../commands/commands.ts";
import { IssueCreated, IssueStarted } from "../../events/events.ts";
import { workshop } from "../../project.config.ts";
import { outlineOf } from "../../workflows.ts";

const issueNum = 1;
const markdown = workshop.workflows.find(({ id }) => id === "markdown")!;

export default {
  description:
    "rejects a markdown document that draws a sketch it has not saved",
  given: [
    IssueCreated.create({ issueNum }),
    IssueStarted.create({
      issueNum,
      prompt: "Explain the log",
      title: "The log",
      claude: {},
      workflow: outlineOf(markdown),
    }),
  ],
  when: [
    UpsertMarkdown.create({
      issueNum,
      markdown: "# The log\n\n```excalidraw\nflow\n```",
    }),
  ],
  rejected: 'The markdown draws sketches that are not saved: "flow".',
} satisfies Scenario;
