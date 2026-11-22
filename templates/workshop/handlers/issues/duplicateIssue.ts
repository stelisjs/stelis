import { defineHandler } from "stelisjs";
import {
  CreateIssue,
  DuplicateIssue,
  SetupWorktree,
} from "../../commands/commands.ts";
import {
  IssueDeleted,
  IssueDependencyAdded,
  IssueDependencyRemoved,
  IssueMarkedDone,
} from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import { readIssue } from "../../projections/issueProjection.ts";
import { closeSessions } from "../../workshop.ts";

export default defineHandler({
  trigger: DuplicateIssue,
  handler: async ({ payload }, ctx) => {
    const source = await readIssue(ctx.getState, payload.issueNum);
    if (source.status === "new") {
      throw new Error("The issue is not started yet.");
    }
    const state = await ctx.getState(issueList);
    const dependencies = Object.values(state.issues).filter(
      (issue) => issue.parent === source.issueNum,
    );

    const created = await CreateIssue.send({
      dependencyOf: payload.replace ? source.parent : undefined,
    });
    if (created.status !== "done") {
      throw new Error(created.reason);
    }
    const { issueNum } = created.result!;

    const started = await SetupWorktree.send({
      issueNum,
      title: source.title,
      prompt: source.prompt,
      claude: source.claude,
      workflow: payload.workflow,
    });
    if (started.status !== "done") {
      await ctx.emit(IssueDeleted.create({ issueNum }));
      throw new Error(started.reason);
    }

    if (payload.replace) {
      for (const dependency of dependencies) {
        await ctx.emit(
          IssueDependencyAdded.create({
            issueNum,
            dependsOn: dependency.issueNum,
          }),
        );
      }
      if (source.parent !== undefined) {
        await ctx.emit(
          IssueDependencyRemoved.create({
            issueNum: source.parent,
            dependsOn: source.issueNum,
          }),
        );
      }
    }
    if (payload.close && source.status === "open") {
      await ctx.emit(IssueMarkedDone.create({ issueNum: source.issueNum }));
      await closeSessions(ctx, source);
    }
    return { issueNum };
  },
});
