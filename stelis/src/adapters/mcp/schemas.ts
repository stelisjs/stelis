import { z } from "zod";
import { botAttachmentSchema } from "../../core/bots/definitions/attachment.js";
import { MAX_MESSAGES_PAGE } from "../../core/bots/services/chat-service.js";
import { Forwarded } from "../../core/system/events/stelis-events.js";

const nonempty = z.string().trim().min(1);
const jsonRecord = z.record(z.string(), z.json());

export function sessionIds(session: { runId?: string } = {}) {
  return { runId: sessionId(session.runId) };
}

function sessionId(id: string | undefined) {
  return id === undefined ? nonempty : nonempty.optional().transform(() => id);
}

type SessionIds = ReturnType<typeof sessionIds>;

export const getRunInput = z.strictObject({
  runId: nonempty,
});

export const completionInput = z.strictObject({
  runId: nonempty,
  data: jsonRecord,
});

const runStatus = z.enum(["running", "succeeded", "failed"]);

const completionContract = z.strictObject({
  outcome: z.enum(["success", "failure"]),
  schema: jsonRecord,
  exact: z.boolean(),
  limitations: z.array(z.string()),
});

export const getRunOutput = z.strictObject({
  runId: z.string(),
  runType: z.string(),
  status: runStatus,
  tags: jsonRecord,
  correlationId: z.string(),
  data: jsonRecord.optional(),
  completion: z.strictObject({
    success: completionContract,
    failure: completionContract,
  }),
});

export const completionOutput = z.strictObject({
  runId: z.string(),
  status: z.enum(["succeeded", "failed"]),
});

export function sendMessageInput(ids: SessionIds) {
  return z.strictObject({
    runId: ids.runId,
    channelId: nonempty,
    message: z.string(),
    done: z
      .literal(true)
      .optional()
      .describe(
        "Set it on the message that reports the work you were asked for is finished; leave it out of a question.",
      ),
  });
}

export const sendMessageOutput = z.strictObject({
  status: z.literal("accepted"),
});

export function getMessageInput(ids: SessionIds) {
  return z.strictObject({ runId: ids.runId, messageId: nonempty });
}

const channelMessage = z.strictObject({
  messageId: z.string(),
  channelId: z.string(),
  replyTo: z.string().optional(),
  authorId: z.string(),
  mentions: z.array(z.string()),
  content: z.string(),
  forwarded: Forwarded.optional(),
  notice: z.literal("session-finished").optional(),
  done: z.literal(true).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  runId: z.string().optional(),
  at: z.string(),
  attachments: z.array(botAttachmentSchema).optional(),
});

export const getMessageOutput = z.strictObject({ message: channelMessage });

export function getMessagesInput(ids: SessionIds) {
  return z.strictObject({
    runId: ids.runId,
    channelId: nonempty,
    before: nonempty
      .optional()
      .describe("Only messages before this message id."),
    size: z.number().int().min(1).max(MAX_MESSAGES_PAGE).default(10),
  });
}

export const getMessagesOutput = z.strictObject({
  messages: z.array(channelMessage),
});

export function listChannelsInput(ids: SessionIds) {
  return z.strictObject({ runId: ids.runId });
}

const subscription = z.strictObject({
  bot: z.string(),
  notify: z.enum(["all", "mentions"]),
});

export const listChannelsOutput = z.strictObject({
  channels: z.array(
    z.strictObject({
      channelId: z.string(),
      name: z.string(),
      public: z.boolean(),
      joined: z.boolean(),
      bots: z.array(subscription),
      topic: z.string().optional(),
      thread: z
        .strictObject({
          from: z.string(),
          by: z.string(),
          status: z.enum(["open", "resolved"]),
          summary: z.string().optional(),
        })
        .optional(),
      lastMessageAt: z.string().optional(),
    }),
  ),
});

export function joinChannelInput(ids: SessionIds) {
  return z.strictObject({
    runId: ids.runId,
    channelId: nonempty,
    notify: subscription.shape.notify
      .default("mentions")
      .describe(
        'Leave it out to start your turn only when mentioned; "all" starts it on every message of the user.',
      ),
  });
}

export const joinChannelOutput = z.strictObject({
  channelId: z.string(),
  notify: subscription.shape.notify,
});

export function leaveChannelInput(ids: SessionIds) {
  return z.strictObject({ runId: ids.runId, channelId: nonempty });
}

export const leaveChannelOutput = z.strictObject({ channelId: z.string() });

export function runToolInput(ids: SessionIds) {
  return z.strictObject({
    runId: ids.runId,
    tool: nonempty,
    input: z.unknown(),
  });
}

export const runToolOutput = z.strictObject({
  commandId: z.string().optional(),
  status: z.enum(["done", "rejected", "failed", "pending"]).optional(),
  caused: z.array(jsonRecord).optional(),
  result: jsonRecord.optional(),
  reason: z.string().optional(),
});
