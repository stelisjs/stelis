import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sh } from "stelisjs";
import { repositoryRoot } from "./git/git.ts";
import type { Workshop } from "./workshop.ts";

const root = dirname(fileURLToPath(import.meta.url));
const target = repositoryRoot(resolve(root, "../.."));

const port = Number(process.env.WORKSHOP_PORT ?? 4234);
const uiPort = Number(process.env.WORKSHOP_UI_PORT ?? 4236);
const db = process.env.WORKSHOP_DB ?? "postgres://stelis:stelis@localhost:5433/workshop";

export const workshop: Workshop = {
  root,
  target,
  mainBranch: "main",
  worktreeRoot: `${target}.worktrees`,
  port,
  uiPort,
  url: `http://localhost:${port}`,
  db,
  workflows: [
    {
      name: "Implement",
      stages: [
        { kind: "setup", command: "pnpm install && pnpm build" },
        { kind: "implement", prompt: "implementPrompt" },
        { kind: "format", command: "pnpm format" },
        { kind: "lint", command: "pnpm lint" },
        { kind: "test", command: "pnpm test" },
        { kind: "preview", command: sh`node ${join(root, "scripts/preview.ts")}` },
        { kind: "commit", prompt: "commitPrompt" },
        {
          kind: "merge",
          command: sh`node ${join(root, "scripts/merge.ts")} {{branch}}`,
          prompt: "rebasePrompt",
        },
      ],
    },
    {
      name: "Implement, review",
      stages: [
        { kind: "setup", command: "pnpm install && pnpm build" },
        { kind: "implement", model: "opus", prompt: "implementPrompt" },
        { kind: "review", model: "opus", prompt: "reviewPrompt" },
        { kind: "format", command: "pnpm format" },
        { kind: "lint", command: "pnpm lint" },
        { kind: "test", command: "pnpm test" },
        { kind: "preview", command: sh`node ${join(root, "scripts/preview.ts")}` },
        { kind: "commit", prompt: "commitPrompt" },
        {
          kind: "merge",
          command: sh`node ${join(root, "scripts/merge.ts")} {{branch}}`,
          prompt: "rebasePrompt",
        },
      ],
    },
    {
      name: "Plan, approve, implement, review",
      stages: [
        { kind: "setup", command: "pnpm install && pnpm build" },
        { kind: "plan", model: "fable", prompt: "planPrompt" },
        { kind: "approval" },
        { kind: "implement", model: "opus", prompt: "implementPlanPrompt" },
        { kind: "review", model: "fable", prompt: "reviewPlanPrompt" },
        { kind: "format", command: "pnpm format" },
        { kind: "lint", command: "pnpm lint" },
        { kind: "test", command: "pnpm test" },
        { kind: "preview", command: sh`node ${join(root, "scripts/preview.ts")}` },
        { kind: "commit", prompt: "commitPrompt" },
        {
          kind: "merge",
          command: sh`node ${join(root, "scripts/merge.ts")} {{branch}}`,
          prompt: "rebasePrompt",
        },
      ],
    },
  ],
};
