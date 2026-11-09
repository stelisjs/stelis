import { join } from "node:path";
import { defineWorkflow, sh } from "stelisjs";
import { IssueMerged, MergeFailed, MergeStarted, TrunkMoved } from "../events/events.ts";
import { issues } from "../events/projection.ts";
import { revParse } from "../git/git.ts";
import { workshop } from "../project.config.ts";

export const mergeCommand = (branch: string) =>
  sh`node ${join(workshop.root, "scripts/merge.ts")} ${branch}`;

export const merge = defineWorkflow({
  trigger: MergeStarted,
  handler: async ({ payload: { issueNum, into, checkout } }, { getState, execute, emit }) => {
    const { findIssue } = await getState(issues);
    const { branch = "" } = findIssue(issueNum);
    const { exitCode } = await execute({
      cwd: checkout,
      tags: { issueNum },
      command: mergeCommand(branch),
    });
    if (exitCode !== 0) {
      await emit(MergeFailed.create({ issueNum, reason: `The merge into ${into} failed.` }));
      return;
    }
    const head = await revParse(checkout, branch);
    const sha = await revParse(checkout, into);
    await emit(IssueMerged.create({ issueNum, head, sha }));
    if (into === workshop.mainBranch) await emit(TrunkMoved.create({ sha }));
  },
});
