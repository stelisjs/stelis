import {
  defineProcessManager,
  PostSystemMessage,
  SetThreadDirectory,
} from "stelisjs";
import {
  CommandFailed,
  CommandHandled,
  RunStarted,
  type Envelope,
} from "stelisjs/events";
import * as commands from "../commands/commands.ts";
import { IssueStarted } from "../events/events.ts";
import {
  StageName,
  StepRef,
  type StageEntry,
  type StageOutcome,
} from "../events/schema.ts";
import { issueRouter } from "../bots/issueRouter.ts";
import {
  canAutoExecute,
  issues,
  nextStage,
  type Issue,
} from "../projections/issues.ts";
import { entryText } from "../projections/status.ts";

export const runFirstStage = defineProcessManager({
  trigger: IssueStarted,
  handler: async ({ payload }, { sendCommand }) => {
    const { issueNum, stages } = payload;
    const [first] = stages;
    if (first !== undefined) {
      await sendCommand(commands[first].create({ issueNum }), {
        await: false,
      });
    }
  },
});

export const runNextStage = defineProcessManager({
  trigger: CommandHandled,
  where: ({ payload }) => StageName.safeParse(payload.command).success,
  handler: async ({ payload }, { getState, sendCommand }) => {
    const { commandId } = payload;
    const state = await getState(issues);
    const issue = Object.values(state.issues).find(({ steps }) =>
      steps.some(({ stepId }) => stepId === commandId),
    );
    const next = issue && nextStage(issue, StageName.parse(payload.command));
    if (
      issue !== undefined &&
      next !== undefined &&
      canAutoExecute(issue, commands[next])
    ) {
      await sendCommand(commands[next].create({ issueNum: issue.issueNum }), {
        await: false,
      });
    }
  },
});

export const setIssueDirectory = defineProcessManager({
  trigger: CommandHandled,
  where: ({ payload }) => payload.command === commands.Setup.name,
  handler: async ({ payload }, { getState, sendCommand }) => {
    const state = await getState(issues);
    const issue = issueOfStep(state.issues, payload.commandId);
    if (issue?.thread !== undefined && issue.worktree !== undefined) {
      await sendCommand(
        SetThreadDirectory.create({ ...issue.thread, cwd: issue.worktree }),
      );
    }
  },
});

const ROUTED_FAILURES = 3;

function issueOfStep(
  all: Record<number, Issue>,
  stepId: string | undefined,
): Issue | undefined {
  return Object.values(all).find(({ steps }) =>
    steps.some((step) => step.stepId === stepId),
  );
}

function stepIdOf(event: Envelope): string | undefined {
  if (RunStarted.is(event)) {
    return StepRef.safeParse(event.payload.tags).data?.stepId;
  }
  if (CommandHandled.is(event) || CommandFailed.is(event)) {
    const { command, commandId } = event.payload;
    return StageName.safeParse(command).success ? commandId : undefined;
  }
  return undefined;
}

export const postStageEntries = defineProcessManager({
  trigger: [RunStarted, CommandHandled, CommandFailed],
  where: (event) => stepIdOf(event) !== undefined,
  handler: async (event, { getState }) => {
    const stepId = stepIdOf(event);
    const state = await getState(issues);
    const issue = issueOfStep(state.issues, stepId);
    const step = issue?.steps.find((each) => each.stepId === stepId);
    if (issue?.thread === undefined || step === undefined) {
      return;
    }
    const { issueNum, thread } = issue;
    const ended = !RunStarted.is(event);
    const next = nextStage(issue, step.stage);
    let outcome: StageOutcome;
    if (step.status === "failed") {
      outcome = "failed";
    } else if (next !== undefined) {
      outcome = canAutoExecute(issue, commands[next])
        ? "succeeded"
        : "waiting-approval";
    } else {
      outcome = issue.status === "merged" ? "succeeded" : "stopped";
    }
    const statuses: StageEntry["status"][] = [
      ...(!ended || step.runId === undefined ? ["started" as const] : []),
      ...(ended ? [outcome] : []),
    ];
    const failures = issue.steps.filter(
      (each) => each.stage === step.stage && each.status === "failed",
    );
    const routed =
      failures.findIndex((each) => each.stepId === step.stepId) <
      ROUTED_FAILURES;
    for (const status of statuses) {
      const entry = {
        issueNum,
        stepId: step.stepId,
        stage: step.stage,
        status,
      };
      await PostSystemMessage.send({
        ...thread,
        content: entryText(entry),
        ...(status === "failed" && routed
          ? { mentions: [issueRouter.id] }
          : {}),
        data: entry,
      });
    }
  },
});
