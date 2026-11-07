import { join } from "node:path";
import { defineWorkflow, sh } from "stelisjs";
import {
  RebaseAborted,
  RebaseRunStarted,
  RebaseStarted,
  ResolutionStarted,
  ResolverRunStarted,
  IssueRebased,
  TurnEnded,
} from "../events/events.ts";
import { findIssue, openClaude, issues } from "../events/projection.ts";
import { isAncestor, rebaseInProgress, rebaseTarget, revParse } from "../git/git.ts";
import { claude, claudeFlags, issueText, resolvePrompt, type Workshop } from "../workshop.ts";

export const rebaseCommand = (workshop: Workshop, onto: string) =>
  sh`node ${join(workshop.root, "scripts/rebase.ts")} ${onto}`;

async function outcome(issueNum: number, worktree: string, onto: string) {
  const target = await rebaseTarget(worktree, onto);
  const base = await revParse(worktree, target);
  const sha = await revParse(worktree, "HEAD");
  return (await isAncestor(worktree, base, sha))
    ? IssueRebased.create({
        issueNum,
        onto: target,
        base,
        sha,
        rebasedAt: new Date().toISOString(),
      })
    : RebaseAborted.create({
        issueNum,
        reason: `The rebase was aborted; the branch is not on ${target}.`,
      });
}

export const rebase = (workshop: Workshop) =>
  defineWorkflow({
    name: "rebase",
    trigger: RebaseStarted,
    concurrency: { limit: Infinity },
    handler: async ({ payload: { issueNum, onto } }, { fold, execute, emit }) => {
      const { worktree = "" } = findIssue(await fold(issues), issueNum);
      try {
        await execute({
          cwd: worktree,
          command: async ({ runId }) => {
            await emit(RebaseRunStarted.create({ issueNum, runId }));
            return rebaseCommand(workshop, onto);
          },
        });
      } catch (error) {
        if (!(await rebaseInProgress(worktree))) throw error;
        await emit(ResolutionStarted.create({ issueNum, startedAt: new Date().toISOString() }));
        return;
      }
      await emit(await outcome(issueNum, worktree, onto));
    },
  });

export const resolve = (workshop: Workshop) =>
  defineWorkflow({
    name: "resolve",
    trigger: ResolutionStarted,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, { fold, execute, emit }) => {
      const issue = findIssue(await fold(issues), payload.issueNum);
      const { issueNum, worktree = "", claude: options = {} } = issue;
      const onto = await rebaseTarget(worktree, issue.rebase?.onto ?? workshop.mainBranch);
      await execute({
        cwd: worktree,
        command: async ({ runId }) => {
          await emit(ResolverRunStarted.create({ issueNum, runId, sessionId: runId }));
          return claude(
            workshop.url,
            ...claudeFlags(options),
            "--session-id",
            runId,
            resolvePrompt(issueText(issue), onto),
          );
        },
      });
    },
  });

export const resolved = defineWorkflow({
  name: "resolved",
  trigger: TurnEnded,
  concurrency: { limit: Infinity },
  handler: async ({ payload }, { fold, emit, runs }) => {
    const issue = Object.values((await fold(issues)).issues).find(
      (issue) =>
        issue.status === "resolving" && issue.rebase?.resolver?.sessionId === payload.sessionId,
    );
    if (!issue?.worktree || !issue.rebase || (await rebaseInProgress(issue.worktree))) return;
    await emit(await outcome(issue.issueNum, issue.worktree, issue.rebase.onto));
    const runId = openClaude(issue.rebase.resolver);
    if (runId) await runs.fail(runId, { reason: "The rebase is over." });
  },
});
