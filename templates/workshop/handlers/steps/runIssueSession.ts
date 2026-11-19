import { defineHandler, stelisCommands } from "stelisjs";
import { RunIssueSession, UpsertMarkdown, UpsertPlan } from "../../commands/commands.ts";
import { WorktreeSnapshotTaken } from "../../events/events.ts";
import { issues, type Issue } from "../../projections/issuesProjection.ts";
import { issueValues, savedFor, sessionToResume } from "../../projections/issuesSelectors.ts";
import type { ClaudeOptions, StepResult } from "../../events/schema.ts";
import { snapshot } from "../../git/git.ts";
import { sessionTypeNamed } from "../../sessions/sessionTypes.ts";
import {
  checkIfIssueIsReady,
  endStage,
  failurePrompt,
  recordRebase,
  sessionDirectoryOf,
} from "../../workshop.ts";

const SAVES = { plan: UpsertPlan, markdown: UpsertMarkdown };

interface Resumed {
  sessionId: string;
  claude?: ClaudeOptions;
  sessionType?: string;
}

function resumedOf(
  issue: Issue,
  session: "last" | "new" | { stepId: string; sessionId: string } | undefined,
  stage: string | undefined,
): Resumed | undefined {
  if (typeof session !== "object") {
    const last = sessionToResume(issue, session, stage);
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
  handler: async ({ payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, stage, failure } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);

    const resumed = resumedOf(issue, payload.session, stage);
    const saved = savedFor(issue, stage);
    const saves = saved && SAVES[saved];
    const type = sessionTypeNamed(payload.sessionType ?? resumed?.sessionType ?? "session");
    const cwd = sessionDirectoryOf(issue);
    const start = issue.worktree ? await snapshot(cwd).catch(() => undefined) : undefined;
    if (start !== undefined) {
      await ctx.emit(WorktreeSnapshotTaken.create({ issueNum, snapshot: start }));
    }
    const ran = await stelisCommands.RunAgentSession.send({
      ...(resumed ? resumed.claude : issue.claude),
      ...payload.claude,
      values: { ...issueValues(issue), ...payload.values },
      prompt:
        payload.prompt ??
        (failure ? failurePrompt(issue, failure.stage, failure.output) : undefined),
      resume: resumed?.sessionId,
      sessionType: type.id,
      cwd,
      endOn: saves?.name,
    });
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
    const message =
      entry && UpsertPlan.is(entry)
        ? entry.payload.plan
        : entry && UpsertMarkdown.is(entry)
          ? entry.payload.markdown
          : end.message;
    const result: StepResult =
      outcome === "failed"
        ? { outcome, output: "Claude exited before its turn ended." }
        : { outcome, message };
    return stage === undefined ? result : endStage(ctx, { issueNum, stage }, result);
  },
});
