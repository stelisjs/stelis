import { defineHandler } from "stelisjs";
import { ReadRepository } from "../../commands/commands.ts";
import { log, worktrees } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";

export default defineHandler({
  trigger: ReadRepository,
  handler: async () => ({
    path: workshop.target,
    mainBranch: workshop.mainBranch,
    preview: workshop.preview,
    setup: workshop.setup,
    format: workshop.format,
    lint: workshop.lint,
    test: workshop.test,
    worktrees: await worktrees(workshop.target),
    commits: await log(workshop.target, workshop.mainBranch, 40),
  }),
});
