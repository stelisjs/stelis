import { join } from "node:path";
import { defineHandler } from "stelisjs";
import { SetupWorktree } from "../../commands/commands.ts";
import { IssueStarted, WorktreeCreated } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import { addWorktree, revParse } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import { isSessionTypeName } from "../../sessions/sessionTypes.ts";
import { outlineOf, sessionTypesOf } from "../../workflows.ts";
import { branchOf } from "../../workshop.ts";

export default defineHandler({
  trigger: SetupWorktree,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ payload }, ctx) => {
    const { issueNum } = payload;
    const { findIssue } = await ctx.getState(issueList);
    const issue = findIssue(issueNum);
    if (issue.status !== "new") {
      throw new Error("The issue is already being implemented.");
    }
    const title = payload.title || issue.title;
    if (!title && !payload.prompt.trim()) {
      throw new Error("Give the issue a title or a description.");
    }
    const named = payload.workflow;
    const chosen = workshop.workflows.find(
      ({ id }) => named === undefined || id === named,
    );
    if (!chosen) {
      throw new Error(
        named
          ? `There is no workflow "${named}".`
          : "The config lists no workflows.",
      );
    }
    const workflow = outlineOf(chosen);
    const missing = sessionTypesOf(chosen).find(
      (type) => !isSessionTypeName(type),
    );
    if (missing) {
      throw new Error(`${chosen.name}: there is no session type "${missing}".`);
    }

    const { prompt, claude } = payload;
    if (workflow.worktree === false) {
      await ctx.emit(
        IssueStarted.create({ issueNum, prompt, title, claude, workflow }),
      );
      return;
    }
    const { branch, directory } = branchOf(issueNum, title);
    const worktree = join(workshop.worktreeRoot, directory);
    await addWorktree(workshop.target, worktree, branch, workshop.mainBranch);
    await ctx.emit(
      WorktreeCreated.create({
        issueNum,
        prompt,
        title,
        branch,
        worktree,
        base: await revParse(workshop.target, workshop.mainBranch),
        claude,
        workflow,
      }),
    );
  },
});
