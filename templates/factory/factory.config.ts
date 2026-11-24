import { resolve } from "node:path";
import type { CommandDef } from "stelisjs";
import * as commands from "./commands/commands.ts";
import type { IssueRef, StageName } from "./events/schema.ts";
import { repositoryRoot } from "./git/git.ts";

export type StageCommand = CommandDef<StageName, typeof IssueRef>;

export interface Scenario {
  id: string;
  name: string;
  description: string;
  stages: StageCommand[];
}

export interface Factory {
  target: string;
  mainBranch: string;
  worktreeRoot: string;
  scenarios: Scenario[];
}

const target = repositoryRoot(resolve(import.meta.dirname, "../.."));

export const factory: Factory = {
  target,
  mainBranch: "main",
  worktreeRoot: `${target}.factory-worktrees`,
  scenarios: [
    {
      id: "implement-simplify",
      name: "Implement, simplify",
      description:
        "One session implements the issue, a second simplifies its changes.",
      stages: [
        commands.Setup,
        commands.Implement,
        commands.Simplify,
        commands.Format,
        commands.Lint,
        commands.Test,
        commands.Commit,
      ],
    },
    {
      id: "implement-review",
      name: "Implement, review",
      description:
        "One session implements the issue, a second reviews and fixes its changes.",
      stages: [
        commands.Setup,
        commands.Implement,
        commands.Review,
        commands.Format,
        commands.Lint,
        commands.Test,
        commands.Commit,
      ],
    },
    {
      id: "plan-implement-review",
      name: "Plan, implement, review",
      description:
        "One session plans, a second implements the plan, a third reviews the changes against it.",
      stages: [
        commands.Setup,
        commands.Plan,
        commands.Implement,
        commands.Review,
        commands.Format,
        commands.Lint,
        commands.Test,
        commands.Commit,
      ],
    },
  ],
};
