import type { Scenario } from "stelisjs/testing";
import { UpsertPlan } from "../../commands/commands.ts";
import { IssueCreated, IssueStarted } from "../../events/events.ts";
import { workshop } from "../../project.config.ts";
import { issue } from "../../projections/issueProjection.ts";
import { outlineOf } from "../../workflows.ts";

const issueNum = 1;
const planned = workshop.workflows.find(
  ({ id }) => id === "plan-implement-review",
)!;

const page = [
  { type: "rectangle" as const, x: 0, y: 0, width: 400, height: 300 },
];
const store = [
  { type: "ellipse" as const, x: 0, y: 0, width: 200, height: 200 },
];
const drawn = (...names: string[]) =>
  names.map((name) => `\`\`\`excalidraw\n${name}\n\`\`\``).join("\n\n");

export default {
  description: "saves a plan and keeps the sketches it still draws",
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
      plan: `1. Add the page\n\n${drawn("page", "store")}`,
      sketches: { page, store },
    }),
    UpsertPlan.create({
      issueNum,
      plan: `1. Add the log page\n\n${drawn("page")}`,
    }),
    UpsertPlan.create({ issueNum, plan: "1. Add the log page" }),
  ],
  expectProjection: [
    issue(issueNum),
    {
      issues: {
        [issueNum]: {
          plans: [
            {
              plan: `1. Add the page\n\n${drawn("page", "store")}`,
              sketches: { page, store },
            },
            {
              plan: `1. Add the log page\n\n${drawn("page")}`,
              sketches: { page },
            },
            { plan: "1. Add the log page", sketches: {} },
          ],
        },
      },
    },
  ],
} satisfies Scenario;
