import { join } from "node:path";
import { defineWorkflow, sh } from "stelisjs";
import {
  IssueMerged,
  MergeFailed,
  MergeRunStarted,
  MergeStarted,
  TrunkMoved,
} from "../events/events.ts";
import { findIssue, issues, runsOf } from "../events/projection.ts";
import { revParse } from "../git/git.ts";
import type { Workshop } from "../workshop.ts";

export const mergeCommand = (workshop: Workshop, branch: string) =>
  sh`node ${join(workshop.root, "scripts/merge.ts")} ${branch}`;

export const merge = (workshop: Workshop) =>
  defineWorkflow({
    name: "merge",
    trigger: MergeStarted,
    handler: async ({ payload: { issueNum, into, checkout } }, { fold, execute, emit, runs }) => {
      const { branch = "" } = findIssue(await fold(issues), issueNum);
      try {
        await execute({
          cwd: checkout,
          command: async ({ runId }) => {
            await emit(MergeRunStarted.create({ issueNum, runId }));
            return mergeCommand(workshop, branch);
          },
        });
      } catch {
        await emit(MergeFailed.create({ issueNum, reason: `The merge into ${into} failed.` }));
        return;
      }
      const head = await revParse(checkout, branch);
      const sha = await revParse(checkout, into);
      await emit(IssueMerged.create({ issueNum, head, sha, mergedAt: new Date().toISOString() }));
      const merged = findIssue(await fold(issues), issueNum);
      for (const runId of runsOf(merged))
        if (runId !== merged.preview?.runId)
          await runs.fail(runId, { reason: "The issue is merged." });
      if (into === workshop.mainBranch)
        await emit(TrunkMoved.create({ sha, at: new Date().toISOString() }));
    },
  });
