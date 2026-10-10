import type { RunState } from "../runs/run-fold.js";
import { workflowNameFromOrigin } from "../runs/workflow.js";
import { BOT_SESSION_RUN_TYPE, WORKFLOW_STEP_RUN_TYPE } from "../stelisRuns.js";

export interface ChatSession {
  runId: string;
  workflow?: string;
  bot?: string;
  workflowId?: string;
  step?: number;
  command?: string;
  cwd?: string;
  // A finished run declared a command for reopening its terminal.
  reopenable?: boolean;
}

/** A started run as a terminal session; `steps` numbers each workflow's steps in start order. */
export function sessionFromRun(
  run: Pick<RunState, "runId" | "runType" | "input" | "workflowId">,
  origin: string,
  steps: Map<string, number>,
): ChatSession {
  const { runId, runType, input, workflowId } = run;
  let step: number | undefined;
  if (runType === WORKFLOW_STEP_RUN_TYPE && workflowId !== undefined) {
    step = (steps.get(workflowId) ?? 0) + 1;
    steps.set(workflowId, step);
  }
  return {
    runId,
    workflowId,
    step,
    bot: runType === BOT_SESSION_RUN_TYPE && typeof input.bot === "string" ? input.bot : undefined,
    workflow:
      workflowId === undefined
        ? undefined
        : typeof input.workflow === "string"
          ? input.workflow
          : (workflowNameFromOrigin(origin) ?? runType),
    command: typeof input.command === "string" ? input.command : undefined,
    cwd: typeof input.cwd === "string" ? input.cwd : undefined,
    reopenable: typeof input.reopenTerminal === "string" || typeof input.reopen === "string",
  };
}
