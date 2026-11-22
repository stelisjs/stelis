import type { Scenario } from "stelisjs/testing";
import { UpsertMarkdown } from "../../commands/commands.ts";
import { IssueCreated, IssueStarted } from "../../events/events.ts";
import { workshop } from "../../project.config.ts";
import { issue } from "../../projections/issueProjection.ts";
import { outlineOf } from "../../workflows.ts";

const issueNum = 1;
const markdown = workshop.workflows.find(({ id }) => id === "markdown")!;

const page = [
  { type: "rectangle" as const, x: 0, y: 0, width: 400, height: 300 },
];
const store = [
  { type: "ellipse" as const, x: 0, y: 0, width: 200, height: 200 },
];
const drawn = (...names: string[]) =>
  names.map((name) => `\`\`\`excalidraw\n${name}\n\`\`\``).join("\n\n");

export default {
  description:
    "saves a markdown document and keeps the sketches it still draws",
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
      markdown: `# The log\n\n${drawn("page", "store")}`,
      sketches: { page, store },
    }),
    UpsertMarkdown.create({
      issueNum,
      markdown: `# The log page\n\n${drawn("page")}`,
    }),
  ],
  expectProjection: [
    issue(issueNum),
    {
      issues: {
        [issueNum]: {
          status: "open",
          worktree: undefined,
          documents: [
            {
              markdown: `# The log\n\n${drawn("page", "store")}`,
              sketches: { page, store },
            },
            {
              markdown: `# The log page\n\n${drawn("page")}`,
              sketches: { page },
            },
          ],
        },
      },
    },
  ],
} satisfies Scenario;
