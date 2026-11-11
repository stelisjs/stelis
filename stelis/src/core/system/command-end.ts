import type { Envelope } from "../events/event.js";
import {
  CommandFailed,
  CommandHandled,
  CommandRejected,
  WorkflowCancelled,
  WorkflowFailed,
  WorkflowSucceeded,
} from "./stelis-events.js";

export type CommandEnd =
  | { status: "done"; result?: Record<string, unknown> }
  | { status: "rejected" | "failed"; reason: string; cancelled?: true };

export function commandEnd(entry: Envelope): { commandId: string; end: CommandEnd } | undefined {
  if (CommandRejected.is(entry) || CommandFailed.is(entry)) {
    const { commandId, reason } = entry.payload;
    const status = CommandRejected.is(entry) ? "rejected" : "failed";
    return { commandId, end: { status, reason } };
  }
  if (CommandHandled.is(entry)) {
    const { commandId, result } = entry.payload;
    return { commandId, end: { status: "done", ...(result ? { result } : {}) } };
  }
  const commandId = entry.causationId;
  if (commandId === undefined) return undefined;
  if (WorkflowSucceeded.is(entry)) {
    const { result } = entry.payload;
    return { commandId, end: { status: "done", ...(result ? { result } : {}) } };
  }
  if (WorkflowFailed.is(entry)) {
    return { commandId, end: { status: "failed", reason: entry.payload.reason } };
  }
  if (WorkflowCancelled.is(entry)) {
    return { commandId, end: { status: "failed", reason: entry.payload.reason, cancelled: true } };
  }
  return undefined;
}

export function isHandlerEnd(entry: Envelope): boolean {
  return CommandHandled.is(entry) || CommandFailed.is(entry);
}
