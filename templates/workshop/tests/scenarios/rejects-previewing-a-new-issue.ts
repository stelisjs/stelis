import type { Scenario } from "stelisjs/testing";
import { PreviewIssue } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";

const issueNum = 1;

export default {
  description: "previews only an issue with a worktree",
  given: [IssueCreated.create({ issueNum })],
  when: [PreviewIssue.create({ issueNum })],
  rejected: /no worktree/,
} satisfies Scenario;
