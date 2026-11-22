import type { Envelope } from "../../eventsourcing/definitions/event.js";
import {
  CommandFailed,
  CommandHandled,
  CommandRejected,
} from "../events/stelis-events.js";

export type CommandEnd =
  | { status: "done"; result?: Record<string, unknown> }
  | { status: "rejected" | "failed"; reason: string; cancelled?: true };

export function commandEnd(
  entry: Envelope,
): { commandId: string; end: CommandEnd } | undefined {
  if (CommandRejected.is(entry)) {
    const { commandId, reason } = entry.payload;
    return { commandId, end: { status: "rejected", reason } };
  }
  if (CommandFailed.is(entry)) {
    const { commandId, reason, cancelled } = entry.payload;
    return {
      commandId,
      end: { status: "failed", reason, ...(cancelled ? { cancelled } : {}) },
    };
  }
  if (CommandHandled.is(entry)) {
    const { commandId, result } = entry.payload;
    return {
      commandId,
      end: { status: "done", ...(result ? { result } : {}) },
    };
  }
  return undefined;
}

export function isHandlerEnd(entry: Envelope): boolean {
  return CommandHandled.is(entry) || CommandFailed.is(entry);
}
