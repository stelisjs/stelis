import {
  defineProcessManager,
  type ProcessManagerRecord,
} from "../../runs/definitions/reaction.js";
import { AdvanceWorkflow } from "../../system/commands/stelis-commands.js";
import {
  ChannelMessageSent,
  CommandFailed,
  CommandHandled,
  CommandRejected,
  RunFailed,
  WorkflowStarted,
} from "../../system/events/stelis-events.js";
import {
  workflowIn,
  workflowOfSession,
  workflowProjection,
} from "../projections/workflows.js";

export function workflowReactions(
  commands: ReadonlySet<string>,
): ProcessManagerRecord {
  return {
    startWorkflowStage: defineProcessManager({
      trigger: WorkflowStarted,
      handler: async ({ payload: { workflowRunId } }) => {
        await AdvanceWorkflow.send(
          { cause: "started", workflowRunId },
          { await: false },
        );
      },
    }),
    endWorkflowCommandStage: defineProcessManager({
      trigger: [CommandHandled, CommandFailed, CommandRejected],
      where: ({ payload }) => commands.has(payload.command),
      handler: async (event) => {
        const { commandId } = event.payload;
        const reason =
          "reason" in event.payload ? event.payload.reason : undefined;
        await AdvanceWorkflow.send(
          {
            cause: "command",
            commandId,
            status: CommandHandled.is(event) ? "succeeded" : "failed",
            ...(reason === undefined ? {} : { reason }),
          },
          { await: false },
        );
      },
    }),
    endWorkflowBotStage: defineProcessManager({
      trigger: ChannelMessageSent,
      where: ({ payload }) => payload.done === true,
      handler: async ({ payload }, { getState }) => {
        const state = await getState(workflowProjection);
        const run = workflowIn(state, payload);
        if (run?.status !== "running") {
          return;
        }
        const { authorId, messageId } = payload;
        await AdvanceWorkflow.send(
          {
            cause: "message",
            workflowRunId: run.workflowRunId,
            authorId,
            messageId,
          },
          { await: false },
        );
      },
    }),
    endWorkflowBotStageOnFailure: defineProcessManager({
      trigger: RunFailed,
      handler: async ({ payload: { runId, data } }, { getState }) => {
        const state = await getState(workflowProjection);
        const run = workflowOfSession(state, runId);
        if (run === undefined) {
          return;
        }
        await AdvanceWorkflow.send(
          {
            cause: "session",
            workflowRunId: run.workflowRunId,
            runId,
            reason: failureOf(data),
            ...(data["stopped"] === true ? { stopped: true as const } : {}),
          },
          { await: false },
        );
      },
    }),
  };
}

function failureOf(data: Record<string, unknown>): string {
  const { reason, exitCode } = data;
  if (typeof reason === "string") {
    return reason;
  }
  return typeof exitCode === "number"
    ? `The session exited with code ${exitCode}.`
    : "The session failed.";
}
