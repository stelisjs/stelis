import type { RunState } from "./run-fold.js";
import {
  BOT_SESSION_RUN_TYPE,
  STEP_RUN_TYPE,
} from "../../system/definitions/stelis-runs.js";

export interface ChatSession {
  runId: string;
  handler?: string;
  bot?: string;
  commandId?: string;
  step?: number;
  command?: string;
  cwd?: string;
  reopenable?: boolean;
}

export function sessionFromRun(
  run: Pick<RunState, "runId" | "runType" | "tags">,
  steps: Map<string, number>,
): ChatSession {
  const { runId, runType, tags } = run;
  const commandId =
    runType === STEP_RUN_TYPE && typeof tags.commandId === "string"
      ? tags.commandId
      : undefined;
  let step: number | undefined;
  if (commandId !== undefined) {
    step = (steps.get(commandId) ?? 0) + 1;
    steps.set(commandId, step);
  }
  return {
    runId,
    commandId,
    step,
    bot:
      runType === BOT_SESSION_RUN_TYPE && typeof tags.bot === "string"
        ? tags.bot
        : undefined,
    handler:
      commandId === undefined
        ? undefined
        : typeof tags.handler === "string"
          ? tags.handler
          : runType,
    command: typeof tags.command === "string" ? tags.command : undefined,
    cwd: typeof tags.cwd === "string" ? tags.cwd : undefined,
    reopenable:
      typeof tags.reopenTerminal === "string" ||
      typeof tags.reopen === "string",
  };
}
