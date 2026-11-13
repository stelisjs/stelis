import { defineHandler } from "stelisjs";
import { ReadRepository } from "../../commands/commands.ts";
import { log, worktrees } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import { outlineOf } from "../../workflows.ts";

export default defineHandler({
  trigger: ReadRepository,
  handler: async () => ({
    path: workshop.target,
    mainBranch: workshop.mainBranch,
    workflows: workshop.workflows.map(outlineOf),
    worktrees: await worktrees(workshop.target),
    commits: await log(workshop.target, workshop.mainBranch, 40),
  }),
});
