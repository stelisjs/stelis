import { join } from "node:path";
import { defineWorkflow, sh } from "stelisjs";
import { PreviewStarted } from "../events/events.ts";
import { findIssue, issues } from "../events/projection.ts";
import { workshop } from "../project.config.ts";

export const previewCommand = () =>
  sh`node ${join(workshop.root, "scripts/preview.ts")} ${workshop.previewDatabase} ${workshop.preview}`;

export const preview = defineWorkflow({
  name: "preview",
  trigger: PreviewStarted,
  concurrency: { limit: Infinity },
  handler: async ({ payload }, { fold, execute }) => {
    const { issueNum, worktree = "" } = findIssue(await fold(issues), payload.issueNum);
    await execute({ cwd: worktree, tags: { issueNum }, command: previewCommand() });
  },
});
