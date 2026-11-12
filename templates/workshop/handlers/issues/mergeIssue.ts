import { defineHandler, sh } from "stelisjs";
import { MergeIssue, StartSession } from "../../commands/commands.ts";
import { IssueMerged, MergeFailed, MergeStarted } from "../../events/events.ts";
import { issues, mergeStage, type Issue } from "../../events/projection.ts";
import { checkedOutBranch, isAncestor, isClean, revParse } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import { fill, readPrompt } from "../../prompts.ts";
import { checkIfIssueIsReady, checkIfWorktreeIsReady, issueText } from "../../workshop.ts";

async function mergeable(issue: Issue): Promise<Issue> {
  const { worktree = "", branch } = issue;
  if (!(await isClean(worktree))) throw new Error(`${worktree} has uncommitted changes.`);
  if (await isAncestor(worktree, "HEAD", workshop.mainBranch))
    throw new Error(`Nothing was committed on ${branch}.`);
  return issue;
}

export default defineHandler({
  trigger: MergeIssue,
  handler: async ({ payload }, { getState, emit, execute, sendCommand }) => {
    const { findIssue } = await getState(issues);
    const found = findIssue(payload.issueNum);
    checkIfIssueIsReady(found);
    checkIfWorktreeIsReady(found);
    const stage = mergeStage(found);
    if (!stage) throw new Error("The issue's workflow has no merge stage.");
    const issue = await mergeable(found);
    const { mainBranch, target } = workshop;
    const current = checkedOutBranch(target);
    if (current !== mainBranch)
      throw new Error(
        `${target} has ${current} checked out, so ${issue.branch} cannot merge into ${mainBranch}.`,
      );
    const { issueNum, branch = "" } = issue;
    await emit(MergeStarted.create({ issueNum, into: mainBranch }));
    const { exitCode, output } = await execute({
      cwd: target,
      tags: { issueNum },
      command: fill(stage.command, { branch: sh`${branch}` }, "The merge command"),
    });
    if (exitCode !== 0) {
      await emit(MergeFailed.create({ issueNum, reason: `The merge into ${mainBranch} failed.` }));
      const prompt = readPrompt(stage.prompt, {
        issue: issueText(issue),
        mainBranch,
        output: output.trim(),
      });
      await sendCommand(StartSession.create({ issueNum, prompt }), { await: false });
      return;
    }
    const head = await revParse(target, branch);
    const sha = await revParse(target, mainBranch);
    await emit(IssueMerged.create({ issueNum, head, sha }));
  },
});
