import type { Envelope } from "../../eventsourcing/definitions/event.js";
import {
  ExecuteCliCommand,
  RunAgentSession,
} from "../../system/commands/stelis-commands.js";
import {
  CommandFailed,
  CommandHandled,
  CommandRejected,
} from "../../system/events/stelis-events.js";
import { HANDLER_ORIGIN_PREFIX } from "../definitions/reaction.js";

/** A `stelis.ExecuteCliCommand` or `stelis.RunAgentSession` command, as the one line a UI shows for it. */
export interface StepLine {
  /** The id of the command. */
  id: string;
  kind: "command" | "session";
  /** The command line; for a session its type, or else the command whose handler started it. */
  name?: string;
  status: "running" | "done" | "failed";
  /** The last lines a finished step wrote; for a failed one the error on the first line and the end of its output under it. */
  output?: string;
}

/** What a projection reads to fold step lines. */
export const stepLineEntries = [
  ExecuteCliCommand,
  RunAgentSession,
  CommandHandled,
  CommandFailed,
  CommandRejected,
] as const;

const DONE_LINES = 20;
const FAILED_LINES = 200;

/** The running line of a step's command; undefined for any other entry. */
export function startedStepLine(entry: Envelope): StepLine | undefined {
  if (ExecuteCliCommand.is(entry)) {
    return {
      id: entry.id,
      kind: "command",
      name: entry.payload.command.replace(/\s+/g, " ").trim(),
      status: "running",
    };
  }
  if (RunAgentSession.is(entry)) {
    const name = entry.payload.sessionType ?? handlerOf(entry.origin);
    return {
      id: entry.id,
      kind: "session",
      ...(name === undefined ? {} : { name }),
      status: "running",
    };
  }
  return undefined;
}

/** The line as `entry` ends it; `line` itself when the entry is not the outcome of its command. */
export function endedStepLine(line: StepLine, entry: Envelope): StepLine {
  if (CommandHandled.is(entry) && entry.payload.commandId === line.id) {
    return handled(line, entry.payload.result ?? {});
  }
  if (
    (CommandFailed.is(entry) || CommandRejected.is(entry)) &&
    entry.payload.commandId === line.id
  ) {
    return failed(line, entry.payload.reason);
  }
  return line;
}

function handlerOf(origin: string): string | undefined {
  return origin.startsWith(HANDLER_ORIGIN_PREFIX)
    ? origin.slice(HANDLER_ORIGIN_PREFIX.length)
    : undefined;
}

const textOf = (value: unknown) =>
  typeof value === "string" ? value : undefined;

function handled(line: StepLine, result: Record<string, unknown>): StepLine {
  const { exitCode, outcome } = result;
  const wrote = textOf(result.output) ?? textOf(result.message) ?? "";
  if (typeof exitCode === "number" && exitCode !== 0) {
    return failed(line, `Exited with code ${exitCode}.\n${wrote}`);
  }
  if (typeof outcome === "string" && outcome !== "done") {
    return failed(line, `The session ${outcome}.\n${wrote}`);
  }
  const last = wrote.trimEnd().split("\n").slice(-DONE_LINES).join("\n");
  return {
    ...line,
    status: "done",
    ...(last.trim() === "" ? {} : { output: last }),
  };
}

function failed(line: StepLine, reason: string): StepLine {
  const [error = "", ...output] = reason.trim().split("\n");
  return {
    ...line,
    status: "failed",
    output: [error, ...output.slice(-FAILED_LINES)].join("\n"),
  };
}
