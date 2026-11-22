import { defineHandler, stelisCommands } from "stelisjs";
import {
  RunIssueSession,
  UpsertMarkdown,
  UpsertPlan,
} from "../../commands/commands.ts";
import { StepStarted, WorktreeSnapshotTaken } from "../../events/events.ts";
import { readIssue, type Issue } from "../../projections/issueProjection.ts";
import {
  issueValues,
  savedFor,
  UNSTAGED_SESSION,
} from "../../projections/issuesSelectors.ts";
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
  session: { stepId: string; sessionId: string } | undefined,
): Resumed | undefined {
  if (session === undefined) {
    return undefined;
  }
  const step = issue.steps.find(({ stepId }) => stepId === session.stepId);
  return { ...session, sessionType: step?.sessionType };
}

export default defineHandler({
  trigger: RunIssueSession,
  concurrency: {
    limit: 1,
    key: ({ id, payload }) =>
      payload.stage === undefined ? id : payload.issueNum,
  },
  handler: async ({ id, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, stage, forStep, failure } = payload;
    const issue = await readIssue(ctx.getState, issueNum);
    checkIfIssueIsReady(issue);

    const resumed = resumedOf(issue, payload.session);
    const saved = savedFor(issue, stage);
    const saves = saved && SAVES[saved];
    const type = sessionTypeNamed(
      payload.sessionType ?? resumed?.sessionType ?? "session",
    );
    const cwd = sessionDirectoryOf(issue);
    const stepId = payload.session?.stepId ?? id;
    await ctx.emit(
      StepStarted.create({
        issueNum,
        stepId,
        step: stage ?? UNSTAGED_SESSION,
        kind: "agent",
        name:
          payload.name ??
          issue.steps.find((step) => step.stepId === forStep)?.step,
        prompt: payload.prompt,
        claude: { ...issue.claude, ...payload.claude },
        stage,
        forStep,
      }),
    );
    const start = issue.worktree
      ? await snapshot(cwd).catch(() => undefined)
      : undefined;
    if (start !== undefined) {
      await ctx.emit(
        WorktreeSnapshotTaken.create({ issueNum, snapshot: start }),
      );
    }
    const ran = await stelisCommands.RunAgentSession.send({
      ...(resumed ? resumed.claude : issue.claude),
      ...payload.claude,
      values: { ...issueValues(issue), ...payload.values },
      prompt:
        payload.prompt ??
        (failure
          ? failurePrompt(issue, failure.stage, failure.output)
          : undefined),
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
    return endStage(ctx, { issueNum, stepId, stage }, result);
  },
});
