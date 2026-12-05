import {
  defineProcessManager,
  type ProcessManagerRecord,
} from "../../runs/definitions/reaction.js";
import { AdvanceWorkflow } from "../../system/commands/stelis-commands.js";
import {
  CommandFailed,
  CommandHandled,
  CommandRejected,
  SessionTurnEnded,
  WorkflowStarted,
} from "../../system/events/stelis-events.js";
import { workflowOfRun, workflowProjection } from "../projections/workflows.js";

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
    endWorkflowStage: defineProcessManager({
      trigger: [CommandHandled, CommandFailed, CommandRejected],
      where: ({ payload }) => commands.has(payload.command),
      handler: async (event) => {
        const { commandId } = event.payload;
        const reason =
          "reason" in event.payload ? event.payload.reason : undefined;
        const message = CommandHandled.is(event)
          ? event.payload.result?.["message"]
          : undefined;
        await AdvanceWorkflow.send(
          {
            cause: "command",
            commandId,
            status: CommandHandled.is(event) ? "succeeded" : "failed",
            ...(reason === undefined ? {} : { reason }),
            ...(typeof message === "string" ? { message } : {}),
          },
          { await: false },
        );
      },
    }),
    tellWorkflowSupervisor: defineProcessManager({
      trigger: SessionTurnEnded,
      handler: async ({ payload: { runId, message } }, { getState }) => {
        const state = await getState(workflowProjection);
        const run = workflowOfRun(state, runId);
        if (run === undefined) {
          return;
        }
        await AdvanceWorkflow.send(
          {
            cause: "asked",
            workflowRunId: run.workflowRunId,
            runId,
            ...(message === undefined ? {} : { message }),
          },
          { await: false },
        );
      },
    }),
  };
}
