import { join } from "node:path";
import { defineWorkflow, sh } from "stelisjs";
import { PreviewRunStarted, PreviewStarted } from "../events/events.ts";
import { findIssue, issues } from "../events/projection.ts";
import type { Workshop } from "../workshop.ts";

export const previewCommand = (workshop: Workshop) =>
  sh`node ${join(workshop.root, "scripts/preview.ts")} ${workshop.previewDatabase} ${workshop.preview}`;

export const preview = (workshop: Workshop) =>
  defineWorkflow({
    name: "preview",
    trigger: PreviewStarted,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, { fold, execute, emit }) => {
      const { issueNum, worktree = "" } = findIssue(await fold(issues), payload.issueNum);
      await execute({
        cwd: worktree,
        command: async ({ runId }) => {
          await emit(PreviewRunStarted.create({ issueNum, runId }));
          return previewCommand(workshop);
        },
      });
    },
  });
