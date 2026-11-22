import type { Scenario } from "stelisjs/testing";
import { AddSlide, UpdateSlide } from "../../commands/commands.ts";
import { IssueCreated, WorktreeCreated } from "../../events/events.ts";
import { workshop } from "../../project.config.ts";
import { outlineOf } from "../../workflows.ts";

const issueNum = 1;
const elements = [{ type: "text" as const, x: 0, y: 0, text: "Log" }];

export default {
  description: "rejects redrawing a slide the sketch does not have",
  given: [
    IssueCreated.create({ issueNum }),
    WorktreeCreated.create({
      issueNum,
      prompt: "",
      title: "Add a log",
      branch: "issue/1-add-a-log",
      worktree: `${workshop.worktreeRoot}/1-add-a-log`,
      base: "0123456789abcdef",
      claude: {},
      workflow: outlineOf(workshop.workflows[0]!),
    }),
  ],
  when: [
    AddSlide.create({
      issueNum,
      title: "Overview",
      plan: "1. Add a log.",
      elements,
    }),
    UpdateSlide.create({ issueNum, slide: 2, elements }),
  ],
  rejected: "There is no slide 2; the sketch has 1.",
} satisfies Scenario;
