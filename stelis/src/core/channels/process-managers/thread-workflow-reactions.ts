import {
  defineProcessManager,
  type ProcessManagerRecord,
} from "../../runs/definitions/reaction.js";
import { AdvanceThreadWorkflow } from "../../system/commands/stelis-commands.js";
import {
  ChannelMessageSent,
  CommandFailed,
  CommandHandled,
  CommandRejected,
  ThreadWorkflowStarted,
} from "../../system/events/stelis-events.js";

export function threadWorkflowReactions(
  commands: ReadonlySet<string>,
): ProcessManagerRecord {
  return {
    startThreadWorkflowStage: defineProcessManager({
      trigger: ThreadWorkflowStarted,
      handler: async ({ payload: { threadId } }) => {
        await AdvanceThreadWorkflow.send(
          { cause: "started", threadId },
          { await: false },
        );
      },
    }),
    endThreadCommandStage: defineProcessManager({
      trigger: [CommandHandled, CommandFailed, CommandRejected],
      where: ({ payload }) => commands.has(payload.command),
      handler: async (event) => {
        const { commandId } = event.payload;
        const reason =
          "reason" in event.payload ? event.payload.reason : undefined;
        await AdvanceThreadWorkflow.send(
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
    endThreadBotStage: defineProcessManager({
      trigger: ChannelMessageSent,
      where: ({ payload }) =>
        payload.done === true && payload.threadId !== undefined,
      handler: async ({ payload: { threadId, authorId, messageId } }) => {
        await AdvanceThreadWorkflow.send(
          { cause: "message", threadId: threadId!, authorId, messageId },
          { await: false },
        );
      },
    }),
  };
}
