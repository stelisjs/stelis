import type { RunState } from "../core/runs/run-fold.js";
import { workflowNameFromOrigin } from "../core/runs/workflow.js";
import { BOT_SESSION_RUN_TYPE, WORKFLOW_STEP_RUN_TYPE } from "../core/system/stelis-runs.js";

export interface ChatSession {
  runId: string;
  workflow?: string;
  bot?: string;
  workflowId?: string;
  step?: number;
  command?: string;
  cwd?: string;
  reopenable?: boolean;
}

export function sessionFromRun(
  run: Pick<RunState, "runId" | "runType" | "tags" | "workflowId">,
  origin: string,
  steps: Map<string, number>,
): ChatSession {
  const { runId, runType, tags, workflowId } = run;
  let step: number | undefined;
  if (runType === WORKFLOW_STEP_RUN_TYPE && workflowId !== undefined) {
    step = (steps.get(workflowId) ?? 0) + 1;
    steps.set(workflowId, step);
  }
  return {
    runId,
    workflowId,
    step,
    bot: runType === BOT_SESSION_RUN_TYPE && typeof tags.bot === "string" ? tags.bot : undefined,
    workflow:
      workflowId === undefined
        ? undefined
        : typeof tags.workflow === "string"
          ? tags.workflow
          : (workflowNameFromOrigin(origin) ?? runType),
    command: typeof tags.command === "string" ? tags.command : undefined,
    cwd: typeof tags.cwd === "string" ? tags.cwd : undefined,
    reopenable: typeof tags.reopenTerminal === "string" || typeof tags.reopen === "string",
  };
}
