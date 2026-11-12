import { defineHandler } from "stelisjs";
import { PreviewIssue } from "../../commands/commands.ts";
import { PreviewStarted } from "../../events/events.ts";
import { commandOf, issues } from "../../events/projection.ts";
import { worktreeOf } from "../../workshop.ts";

export default defineHandler({
  trigger: PreviewIssue,
  concurrency: { limit: Infinity },
  handler: async ({ payload }, { getState, emit, execute }) => {
    const { findIssue } = await getState(issues);
    const issue = findIssue(payload.issueNum);
    const worktree = worktreeOf(issue);
    const command = commandOf(issue, "preview");
    if (!command) throw new Error("The issue's workflow has no preview stage.");
    const { issueNum } = issue;
    await emit(PreviewStarted.create({ issueNum }));
    await execute({ cwd: worktree, tags: { issueNum }, command });
  },
});
