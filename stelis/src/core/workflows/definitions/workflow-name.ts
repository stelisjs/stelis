import type { WorkflowInfo } from "./workflow.js";

export const workflowName = (workflow: {
  id: string;
  info?: WorkflowInfo | Readonly<Record<string, unknown>> | undefined;
}): string =>
  typeof workflow.info?.["name"] === "string"
    ? workflow.info["name"]
    : workflow.id;
