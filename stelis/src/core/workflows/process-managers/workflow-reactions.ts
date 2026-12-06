import {
  defineProcessManager,
  type ProcessManagerRecord,
} from "../../runs/definitions/reaction.js";
import type { Envelope } from "../../eventsourcing/definitions/event.js";
import { SessionEnd } from "../../sessions/definitions/session.js";
import {
  AdvanceWorkflow,
  FinishStage,
} from "../../system/commands/stelis-commands.js";
import {
  CommandFailed,
  CommandHandled,
  CommandRejected,
  SessionTurnEnded,
  WorkflowStarted,
} from "../../system/events/stelis-events.js";
import {
  isSessionStage,
  workflowOfRun,
  workflowProjection,
} from "../projections/workflows.js";

function stageEnding(event: Envelope): {
  status: "succeeded" | "failed";
  reason?: string;
  message?: string;
} {
  if (!CommandHandled.is(event)) {
    const { reason } = event.payload as { reason?: string };
    return { status: "failed", ...(reason === undefined ? {} : { reason }) };
  }
  const { command, result } = event.payload;
  if (!isSessionStage(command)) {
    const message = result?.["message"];
    return {
      status: "succeeded",
      ...(typeof message === "string" ? { message } : {}),
    };
  }
  const end = SessionEnd.safeParse(result);
  const entry = end.success ? end.data.entry : undefined;
  if (
    entry === undefined ||
    !FinishStage.is(entry) ||
    entry.runId !== end.data?.runId
  ) {
    return {
      status: "failed",
      reason: "The session ended without finishing the stage.",
    };
  }
  const { message } = entry.payload;
  return {
    status: "succeeded",
    ...(message === undefined ? {} : { message }),
  };
}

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
        await AdvanceWorkflow.send(
          {
            cause: "command",
            commandId: event.payload.commandId,
            ...stageEnding(event),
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
