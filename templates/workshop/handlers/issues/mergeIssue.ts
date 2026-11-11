import { defineHandler } from "stelisjs";
import { MergeIssue } from "../../commands/commands.ts";
import { IssueMerged, MergeFailed, MergeStarted, TrunkMoved } from "../../events/events.ts";
import { issues, type Issue } from "../../events/projection.ts";
import { checkedOutBranch, isClean, revParse } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import { checkIfIssueIsReady, checkIfWorktreeIsReady, mergeCommand } from "../../workshop.ts";

async function mergeable(issue: Issue): Promise<Issue> {
  const { worktree = "", branch, base = "" } = issue;
  if (!(await isClean(worktree))) throw new Error(`${worktree} has uncommitted changes.`);
  if ((await revParse(worktree, "HEAD")) === base)
    throw new Error(`Nothing was committed on ${branch}.`);
  return issue;
}

export default defineHandler({
  trigger: MergeIssue,
  handler: async ({ payload }, { getState, emit, execute }) => {
    const { findIssue } = await getState(issues);
    const found = findIssue(payload.issueNum);
    checkIfIssueIsReady(found);
    checkIfWorktreeIsReady(found);
    const issue = await mergeable(found);
    const { mainBranch, target } = workshop;
    const current = checkedOutBranch(target);
    if (current !== mainBranch)
      throw new Error(
        `${target} has ${current} checked out, so ${issue.branch} cannot merge into ${mainBranch}.`,
      );
    const { issueNum, branch = "" } = issue;
    await emit(MergeStarted.create({ issueNum, into: mainBranch }));
    const { exitCode } = await execute({
      cwd: target,
      tags: { issueNum },
      command: mergeCommand(branch),
    });
    if (exitCode !== 0) {
      await emit(MergeFailed.create({ issueNum, reason: `The merge into ${mainBranch} failed.` }));
      return;
    }
    const head = await revParse(target, branch);
    const sha = await revParse(target, mainBranch);
    await emit(IssueMerged.create({ issueNum, head, sha }));
    await emit(TrunkMoved.create({ sha }));
  },
});
