import { z } from "zod";
import { botAttachmentSchema } from "../../core/bots/definitions/attachment.js";
import {
  DEFAULT_CHAT_HISTORY_LIMIT,
  MAX_CHAT_HISTORY_LIMIT,
} from "../../core/bots/projections/chat-history.js";

const nonempty = z.string().trim().min(1);
const jsonRecord = z.record(z.string(), z.json());

export function sessionIds(session: { chatId?: string; runId?: string } = {}) {
  return { chatId: sessionId(session.chatId), runId: sessionId(session.runId) };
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

export function sayInput(ids: SessionIds) {
  return z.strictObject({
    chatId: ids.chatId,
    runId: ids.runId,
    content: z.string().optional(),
    wait: z.boolean().optional(),
    timeoutMs: z.number().int().min(0).max(25_000).optional(),
  });
}

const chatMessage = z.strictObject({
  messageId: z.string(),
  chatId: z.string(),
  threadId: z.string().optional(),
  from: z.enum(["user", "bot", "system"]),
  content: z.string(),
  notice: z.literal("session-finished").optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  runId: z.string().optional(),
  at: z.string(),
  attachments: z.array(botAttachmentSchema).optional(),
});

export const sayOutput = z.strictObject({
  status: z.enum(["accepted", "received", "pending"]),
  message: chatMessage.optional(),
});

export function chatHistoryInput(ids: SessionIds) {
  return z.strictObject({
    chatId: ids.chatId,
    thread: z.string().trim().min(1).optional(),
    before: z.string().trim().min(1).optional(),
    after: z.string().trim().min(1).optional(),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_CHAT_HISTORY_LIMIT)
      .default(DEFAULT_CHAT_HISTORY_LIMIT),
    order: z.enum(["asc", "desc"]).default("desc"),
  });
}

export const chatHistoryOutput = z.strictObject({
  messages: z.array(chatMessage),
  nextCursor: z.string().optional(),
});

export function runToolInput(ids: SessionIds) {
  return z.strictObject({
    chatId: ids.chatId,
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
