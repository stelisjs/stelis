import { defineHandler } from "stelisjs";
import { AbortRebase } from "../../commands/commands.ts";
import { issues } from "../../events/projection.ts";
import { git, rebaseInProgress } from "../../git/git.ts";
import { worktreeOf } from "../../workshop.ts";

export default defineHandler({
  trigger: AbortRebase,
  handler: async ({ payload }, { getState }) => {
    const { findIssue } = await getState(issues);
    const worktree = worktreeOf(findIssue(payload.issueNum));
    if (!(await rebaseInProgress(worktree))) throw new Error("No rebase is in progress.");
    await git(worktree, ["rebase", "--abort"]);
    return { outcome: "failed" as const, output: "The rebase was aborted." };
  },
});
