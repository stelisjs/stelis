import { existsSync } from "node:fs";
import { join } from "node:path";
import { defineHandler } from "stelisjs";
import { SetupWorktree } from "../../commands/commands.ts";
import { WorktreeCreated, WorktreeSetUp } from "../../events/events.ts";
import { issues } from "../../events/projection.ts";
import { isCommandStage, Workflow, type StepResult } from "../../events/schema.ts";
import { addWorktree, revParse } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import { promptFile } from "../../prompts.ts";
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
    const named = payload.workflow;
    const chosen = workshop.workflows.find(({ name }) => named === undefined || name === named);
    if (!chosen)
      throw new Error(
        named ? `There is no workflow "${named}".` : "The config lists no workflows.",
      );
    const workflow = Workflow.safeParse(chosen);
    if (!workflow.success) throw new Error(`${chosen.name}: ${workflow.error.issues[0]?.message}`);
    const missing = workflow.data.stages
      .flatMap((stage) => ("prompt" in stage ? [promptFile(stage.prompt)] : []))
      .find((file) => !existsSync(file));
    if (missing) throw new Error(`${chosen.name}: there is no prompt ${missing}.`);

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
        workflow: workflow.data,
      }),
    );

    const setup = workflow.data.stages.filter(isCommandStage).find(({ kind }) => kind === "setup");
    if (setup) {
      const { exitCode, output } = await ctx.execute({
        cwd: worktree,
        tags: { issueNum, stepId },
        command: setup.command,
      });
      if (exitCode !== 0) return { outcome: "failed", output: output.trim() };
    }

    await ctx.emit(WorktreeSetUp.create({ issueNum, stepId }));
    return { outcome: setup ? "done" : "skipped" };
  },
});
