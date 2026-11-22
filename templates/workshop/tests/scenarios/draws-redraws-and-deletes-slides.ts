import { join } from "node:path";
import type { Scenario } from "stelisjs/testing";
import { AddSlide, DeleteSlide, UpdateSlide } from "../../commands/commands.ts";
import { IssueCreated, WorktreeCreated } from "../../events/events.ts";
import { workshop } from "../../project.config.ts";
import { issue } from "../../projections/issueProjection.ts";
import { outlineOf } from "../../workflows.ts";
import { branchOf } from "../../workshop.ts";

const issueNum = 1;
const { branch, directory } = branchOf(issueNum, "Add a log");

const page = {
  type: "rectangle" as const,
  id: "page",
  x: 0,
  y: 0,
  width: 400,
  height: 300,
};
const store = {
  type: "ellipse" as const,
  id: "store",
  x: 600,
  y: 0,
  width: 200,
  height: 200,
};
const reads = {
  type: "arrow" as const,
  x: 400,
  y: 100,
  start: { id: "page" },
  end: { id: "store" },
};

export default {
  description: "draws, redraws and deletes the slides of a sketch",
  given: [
    IssueCreated.create({ issueNum }),
    WorktreeCreated.create({
      issueNum,
      prompt: "",
      title: "Add a log",
      branch,
      worktree: join(workshop.worktreeRoot, directory),
      base: "0123456789abcdef",
      claude: {},
      workflow: outlineOf(workshop.workflows[0]!),
    }),
  ],
  when: [
    AddSlide.create({
      issueNum,
      title: "The log page",
      plan: "1. Add a page.",
      elements: [page],
    }),
    AddSlide.create({
      issueNum,
      slide: 1,
      title: "Overview",
      plan: "The page reads the store.",
      elements: [page, store, reads],
    }),
    AddSlide.create({
      issueNum,
      title: "Events",
      plan: "2. Read events.",
      elements: [store],
    }),
    UpdateSlide.create({
      issueNum,
      slide: 2,
      title: "The log",
      plan: "1. Add a log page.",
    }),
    DeleteSlide.create({ issueNum, slide: 3 }),
  ],
  expectProjection: [
    issue(issueNum),
    {
      issues: {
        [issueNum]: {
          slides: [
            {
              title: "Overview",
              plan: "The page reads the store.",
              elements: [page, store, reads],
            },
            { title: "The log", plan: "1. Add a log page.", elements: [page] },
          ],
        },
      },
    },
  ],
} satisfies Scenario;
