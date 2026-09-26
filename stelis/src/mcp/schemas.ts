import { z } from "zod";
import { botAttachmentSchema } from "../bots/attachment.js";
import { chatHistoryOptions } from "../bots/chat-history.js";

const nonempty = z.string().trim().min(1);
const jsonRecord = z.record(z.string(), z.json());

export const getTaskInput = z.strictObject({
  taskId: nonempty,
});

export const completionInput = z.strictObject({
  taskId: nonempty,
  data: jsonRecord,
});

const taskStatus = z.enum(["pending", "running", "succeeded", "failed"]);

const completionContract = z.strictObject({
  outcome: z.enum(["success", "failure"]),
  event: z.string(),
  validationMode: z.enum(["merged_input", "data_only"]),
  existingInput: jsonRecord.optional(),
  schema: jsonRecord,
  exact: z.boolean(),
  limitations: z.array(z.string()),
});

export const getTaskOutput = z.strictObject({
  taskId: z.string(),
  taskType: z.string(),
  status: taskStatus,
  input: jsonRecord,
  prompt: z.string().nullable(),
  workflowId: z.string().optional(),
  correlationId: z.string(),
  claimedBy: z.string().optional(),
  data: jsonRecord.optional(),
  completion: z.strictObject({
    success: completionContract,
    failure: completionContract,
  }),
});

export const completionOutput = z.strictObject({
  taskId: z.string(),
  status: z.enum(["succeeded", "failed"]),
  orphaned: z.boolean(),
});

export const sayInput = z.strictObject({
  chatId: nonempty,
  taskId: nonempty,
  // Omitted with `wait` to only wait for the next message, or with `done` to
  // only end the session.
  content: z.string().optional(),
  wait: z.boolean().optional(),
  done: z.boolean().optional(),
  timeoutMs: z.number().int().min(0).max(25_000).optional(),
});

const chatMessage = z.strictObject({
  messageId: z.string(),
  chatId: z.string(),
  from: z.enum(["user", "bot"]),
  content: z.string(),
  at: z.string(),
  attachments: z.array(botAttachmentSchema).optional(),
});

export const sayOutput = z.strictObject({
  messageId: z.string().optional(),
  status: z.enum(["sent", "received", "pending", "done"]),
  message: chatMessage.optional(),
});

export const chatHistoryInput = chatHistoryOptions.extend({
  chatId: nonempty,
});

export const chatHistoryOutput = z.strictObject({
  messages: z.array(chatMessage),
  nextCursor: z.string().optional(),
});

export const runToolInput = z.strictObject({
  chatId: nonempty,
  taskId: nonempty,
  tool: nonempty,
  input: z.unknown(),
});

export const runToolOutput = z.strictObject({
  commandId: z.string(),
  workflowId: z.string().optional(),
  status: z.enum(["done", "rejected", "failed", "pending"]).optional(),
  caused: z.array(jsonRecord).optional(),
  result: jsonRecord.optional(),
  reason: z.string().optional(),
});
