import { join } from "node:path";
import { defineHandler } from "stelisjs";
import { SetupWorktree } from "../../commands/commands.ts";
import { WorktreeCreated, WorktreeSetUp } from "../../events/events.ts";
import { issues } from "../../events/projection.ts";
import type { StepResult } from "../../events/schema.ts";
import { addWorktree, revParse } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import { slugOf } from "../../workshop.ts";

export default defineHandler({
  trigger: SetupWorktree,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ id: stepId, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    if (issue.status !== "new") throw new Error("The issue is already being implemented.");
    const title = payload.title ?? issue.title;
    if (!title && !payload.prompt.trim())
      throw new Error("Give the issue a title or a description.");

    const slug = slugOf(issueNum, title);
    const branch = `issue/${slug}`;
    const worktree = join(workshop.worktreeRoot, slug);
    await addWorktree(workshop.target, worktree, branch, workshop.mainBranch);
    await ctx.emit(
      WorktreeCreated.create({
        issueNum,
        prompt: payload.prompt,
        title,
        branch,
        worktree,
        base: await revParse(workshop.target, workshop.mainBranch),
        claude: payload.claude,
      }),
    );

    if (workshop.setup) {
      const { exitCode, output } = await ctx.execute({
        cwd: worktree,
        tags: { issueNum, stepId },
        command: workshop.setup,
      });
      if (exitCode !== 0) return { outcome: "failed", output: output.trim() };
    }

    await ctx.emit(WorktreeSetUp.create({ issueNum, stepId }));
    return { outcome: workshop.setup ? "done" : "skipped" };
  },
});
