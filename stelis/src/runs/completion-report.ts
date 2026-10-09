import type { CompletionResult } from "./run-service.js";

export interface ReportedCompletion {
  runId: string;
  status: "succeeded" | "failed";
  orphaned: boolean;
}

export function reportCompletion(
  runId: string,
  status: ReportedCompletion["status"],
  result: CompletionResult,
  isWorkflowLive: (workflowId: string) => boolean,
): ReportedCompletion {
  return {
    runId,
    status,
    orphaned: result.workflowId !== undefined && !isWorkflowLive(result.workflowId),
  };
}
