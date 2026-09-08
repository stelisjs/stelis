import type { CompletionResult } from "./task-service.js";

export interface ReportedCompletion {
  taskId: string;
  status: "succeeded" | "failed";
  orphaned: boolean;
}

export function reportCompletion(
  taskId: string,
  status: ReportedCompletion["status"],
  result: CompletionResult,
  isWorkflowLive: (workflowId: string) => boolean,
): ReportedCompletion {
  return {
    taskId,
    status,
    orphaned: result.workflowId !== undefined && !isWorkflowLive(result.workflowId),
  };
}
