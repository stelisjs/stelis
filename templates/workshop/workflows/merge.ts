import { join } from "node:path";
import { defineWorkflow, sh } from "stelisjs";
import {
  IssueMerged,
  MergeFailed,
  MergeRunStarted,
  MergeStarted,
  TrunkMoved,
} from "../events/events.ts";
import { findIssue, issues } from "../events/projection.ts";
import { revParse } from "../git/git.ts";
import { workshop } from "../project.config.ts";

export const mergeCommand = (branch: string) =>
  sh`node ${join(workshop.root, "scripts/merge.ts")} ${branch}`;

export const merge = defineWorkflow({
  name: "merge",
  trigger: MergeStarted,
  handler: async ({ payload: { issueNum, into, checkout } }, { fold, execute, emit }) => {
    const { branch = "" } = findIssue(await fold(issues), issueNum);
    const { exitCode } = await execute({
      cwd: checkout,
      command: async ({ runId }) => {
        await emit(MergeRunStarted.create({ issueNum, runId }));
        return mergeCommand(branch);
      },
    });
    if (exitCode !== 0) {
      await emit(MergeFailed.create({ issueNum, reason: `The merge into ${into} failed.` }));
      return;
    }
    const head = await revParse(checkout, branch);
    const sha = await revParse(checkout, into);
    await emit(IssueMerged.create({ issueNum, head, sha, mergedAt: new Date().toISOString() }));
    if (into === workshop.mainBranch)
      await emit(TrunkMoved.create({ sha, at: new Date().toISOString() }));
  },
});
