import { join } from "node:path";
import { defineWorkflow, sh } from "stelisjs";
import { PreviewStarted } from "../events/events.ts";
import { issues } from "../events/projection.ts";
import { workshop } from "../project.config.ts";

export const previewCommand = () =>
  sh`node ${join(workshop.root, "scripts/preview.ts")} ${workshop.previewDatabase} ${workshop.preview}`;

export const preview = defineWorkflow({
  trigger: PreviewStarted,
  concurrency: { limit: Infinity },
  handler: async ({ payload }, { getState, execute }) => {
    const { findIssue } = await getState(issues);
    const { issueNum, worktree = "" } = findIssue(payload.issueNum);
    await execute({ cwd: worktree, tags: { issueNum }, command: previewCommand() });
  },
});
