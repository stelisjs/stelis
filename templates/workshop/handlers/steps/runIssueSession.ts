import { defineHandler, stelisCommands } from "stelisjs";
import { RunIssueSession, UpsertPlan } from "../../commands/commands.ts";
import { issues, type Issue } from "../../projections/issuesProjection.ts";
import { feedsPlanApproval, sessionToResume } from "../../projections/issuesSelectors.ts";
import type { ClaudeOptions, StepResult } from "../../events/schema.ts";
import { snapshot } from "../../git/git.ts";
import { sessionTypeNamed } from "../../sessions/sessionTypes.ts";
import {
  checkIfIssueIsReady,
  checkIfWorktreeIsReady,
  endStage,
  failurePrompt,
  recordRebase,
  worktreeOf,
} from "../../workshop.ts";

interface Resumed {
  stepId: string;
  sessionId: string;
  claude?: ClaudeOptions;
  sessionType?: string;
}

function resumedOf(
  issue: Issue,
  session: "last" | "new" | { stepId: string; sessionId: string } | undefined,
): Resumed | undefined {
  if (typeof session !== "object") {
    const last = sessionToResume(issue, session);
    return last?.sessionId ? { ...last, sessionId: last.sessionId } : undefined;
  }
  const step = issue.steps.find(({ stepId }) => stepId === session.stepId);
  return { ...session, sessionType: step?.sessionType };
}

export default defineHandler({
  trigger: RunIssueSession,
  concurrency: {
    limit: 1,
    key: ({ id, payload }) => (payload.stage === undefined ? id : payload.issueNum),
  },
  handler: async ({ id, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, stage, failure, forStep } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    checkIfWorktreeIsReady(issue);

    const resumed = resumedOf(issue, payload.session);
    const type = sessionTypeNamed(payload.sessionType ?? resumed?.sessionType ?? "session");
    const cwd = worktreeOf(issue);
    const start = await snapshot(cwd).catch(() => undefined);
    const session = stelisCommands.RunAgentSession.create({
      ...(resumed ? resumed.claude : issue.claude),
      ...payload.claude,
      values: { issueNum: String(issueNum), ...payload.values },
      prompt:
        payload.prompt ??
        (failure ? failurePrompt(issue, failure.stage, failure.output) : undefined),
      resume: resumed?.sessionId,
      sessionType: type.id,
      cwd,
      tags: {
        issueNum,
        stepId: resumed?.stepId ?? id,
        ...(forStep ? { forStep } : {}),
        snapshot: start,
      },
      endOn: feedsPlanApproval(issue, stage) ? UpsertPlan.name : undefined,
    });
    const ran = await ctx.sendCommand(session);
    if (ran.status !== "done") {
      throw new Error(ran.reason);
    }
    const end = ran.result!;
    if (end.outcome === "stopped") {
      return;
    }
    if (end.outcome === "done") {
      await recordRebase(ctx, issue);
    }
    const { outcome, entry } = end;
    const message = entry && UpsertPlan.is(entry) ? entry.payload.plan : end.message;
    const result: StepResult =
      outcome === "failed"
        ? { outcome, output: "Claude exited before its turn ended." }
        : { outcome, message };
    return stage === undefined ? result : endStage(ctx, { issueNum, stage }, result);
  },
});
