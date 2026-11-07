import { join } from "node:path";
import { defineWorkflow, sh } from "stelisjs";
import { MergeFailed, MergeRunStarted, MergeStarted, TaskMerged } from "../events/events.ts";
import { findTask, openClaude, tasks } from "../events/projection.ts";
import { revParse } from "../git/git.ts";
import type { Workshop } from "../workshop.ts";

export const mergeCommand = (workshop: Workshop, branch: string) =>
  sh`node ${join(workshop.root, "scripts/merge.ts")} ${branch}`;

export const merge = (workshop: Workshop) =>
  defineWorkflow({
    name: "merge",
    trigger: MergeStarted,
    handler: async ({ payload: { taskId, into, checkout } }, { fold, execute, emit, runs }) => {
      const { branch = "" } = findTask(await fold(tasks), taskId);
      try {
        await execute({
          cwd: checkout,
          command: async ({ runId }) => {
            await emit(MergeRunStarted.create({ taskId, runId }));
            return mergeCommand(workshop, branch);
          },
        });
      } catch {
        await emit(MergeFailed.create({ taskId, reason: `The merge into ${into} failed.` }));
        return;
      }
      const head = await revParse(checkout, branch);
      const sha = await revParse(checkout, into);
      await emit(TaskMerged.create({ taskId, head, sha, mergedAt: new Date().toISOString() }));
      const open = openClaude(findTask(await fold(tasks), taskId));
      if (open) await runs.fail(open, { reason: "The task is merged." });
    },
  });
