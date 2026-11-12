import { defineHandler, type HandlerContext } from "stelisjs";
import { RunProjectCommand } from "../../commands/commands.ts";
import { IssueFormatted, LintFailed, LintSucceeded } from "../../events/events.ts";
import { issues } from "../../events/projection.ts";
import type { StepResult } from "../../events/schema.ts";
import { workshop } from "../../project.config.ts";
import { checkIfIssueIsReady, worktreeOf } from "../../workshop.ts";

async function runIn(
  ctx: HandlerContext,
  cwd: string,
  tags: { issueNum: number; stepId: string },
  command: string | undefined,
): Promise<StepResult> {
  if (!command) return { outcome: "skipped" };
  const { exitCode, output } = await ctx.execute({ cwd, tags, command });
  return exitCode === 0 ? { outcome: "done" } : { outcome: "failed", output: output.trim() };
}

async function wasStopped(ctx: HandlerContext, issueNum: number, stepId: string) {
  const { findIssue } = await ctx.getState(issues);
  return findIssue(issueNum).steps.find((step) => step.stepId === stepId)?.exit?.stopped;
}

export default defineHandler({
  trigger: RunProjectCommand,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ id: stepId, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, command: name } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const cwd = worktreeOf(issue);

    const result = await runIn(ctx, cwd, { issueNum, stepId }, workshop[name]);

    const passed = result.outcome !== "failed";
    if (name === "format" && passed) await ctx.emit(IssueFormatted.create({ issueNum, stepId }));
    if (name === "lint" && passed) await ctx.emit(LintSucceeded.create({ issueNum, stepId }));
    if (name === "lint" && !passed && !(await wasStopped(ctx, issueNum, stepId)))
      await ctx.emit(LintFailed.create({ issueNum, stepId, output: result.output ?? "" }));
    return result;
  },
});
