import { defineHandler, ExecuteCliCommand } from "stelisjs";
import { MergeIssue } from "../../commands/commands.ts";
import {
  IssueMerged,
  MergeFailed,
  MergeStarted,
  StageEnded,
} from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import type { IssueCard } from "../../projections/issueProjection.ts";
import {
  checkedOutBranch,
  isAncestor,
  isClean,
  revParse,
} from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import {
  checkIfIssueIsReady,
  checkIfWorktreeIsReady,
  closeSessions,
  recordRebase,
} from "../../workshop.ts";

async function mergeable(issue: IssueCard): Promise<IssueCard> {
  const { worktree = "", branch } = issue;
  if (!(await isClean(worktree))) {
    throw new Error(`${worktree} has uncommitted changes.`);
  }
  if (await isAncestor(worktree, "HEAD", workshop.mainBranch)) {
    throw new Error(`Nothing was committed on ${branch}.`);
  }
  return issue;
}

export default defineHandler({
  trigger: MergeIssue,
  handler: async ({ payload }, ctx) => {
    const { getState, emit } = ctx;
    const { findIssue } = await getState(issueList);
    const found = findIssue(payload.issueNum);
    checkIfIssueIsReady(found);
    checkIfWorktreeIsReady(found);
    const issue = await mergeable(found);
    const { mainBranch, target } = workshop;
    const current = checkedOutBranch(target);
    if (current !== mainBranch) {
      throw new Error(
        `${target} has ${current} checked out, so ${issue.branch} cannot merge into ${mainBranch}.`,
      );
    }
    const { issueNum, branch = "" } = issue;
    const { stage } = payload;
    const ended = async (outcome: "done" | "failed", output?: string) => {
      if (stage !== undefined) {
        await emit(StageEnded.create({ issueNum, stage, outcome, output }));
      }
    };
    await emit(MergeStarted.create({ issueNum, into: mainBranch }));
    const ran = await ExecuteCliCommand.send({
      cwd: target,
      command: payload.command,
    });
    if (ran.status !== "done") {
      throw new Error(ran.reason);
    }
    const { exitCode, output } = ran.result!;
    await recordRebase(ctx, issue);
    if (exitCode !== 0) {
      await emit(
        MergeFailed.create({
          issueNum,
          reason: `The rebase and merge into ${mainBranch} failed.`,
        }),
      );
      await ended("failed", output.trim());
      return;
    }
    const head = await revParse(target, branch);
    const sha = await revParse(target, mainBranch);
    await emit(IssueMerged.create({ issueNum, head, sha }));
    await closeSessions(ctx, issue);
    await ended("done");
  },
});
