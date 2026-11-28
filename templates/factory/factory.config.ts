import { resolve } from "node:path";
import * as commands from "./commands/commands.ts";
import type { StageCommand } from "./events/schema.ts";
import { repositoryRoot } from "./git/git.ts";

type ScenarioStage = StageCommand | { stage: StageCommand; model: string };

export interface Scenario {
  id: string;
  name: string;
  description: string;
  stages: ScenarioStage[];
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
        commands.Merge,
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
        commands.Merge,
      ],
    },
    {
      id: "plan-implement-review",
      name: "Plan, implement, review",
      description:
        "One session plans, a second implements the plan, a third reviews the changes against it.",
      stages: [
        commands.Setup,
        { stage: commands.Plan, model: "fable" },
        commands.Implement,
        commands.Review,
        commands.Format,
        commands.Lint,
        commands.Test,
        commands.Commit,
        commands.Merge,
      ],
    },
    {
      id: "implement-opus",
      name: "Implement (Opus)",
      description: "One Opus session implements the issue.",
      stages: [
        commands.Setup,
        { stage: commands.Implement, model: "opus" },
        commands.Format,
        commands.Lint,
        commands.Test,
        commands.Commit,
        commands.Merge,
      ],
    },
    {
      id: "implement-fable",
      name: "Implement (Fable)",
      description: "One Fable session implements the issue.",
      stages: [
        commands.Setup,
        { stage: commands.Implement, model: "fable" },
        commands.Format,
        commands.Lint,
        commands.Test,
        commands.Commit,
        commands.Merge,
      ],
    },
  ],
};
