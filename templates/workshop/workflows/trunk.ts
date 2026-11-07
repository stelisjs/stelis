import { cron, defineWorkflow } from "stelisjs";
import { StartSession } from "../commands/commands.ts";
import { MergeChecked, StageEnded, TrunkMoved } from "../events/events.ts";
import { mergeTarget } from "../handlers/issues.ts";
import {
  issues,
  latestSession,
  runningSession,
  sessionStatus,
  type Issue,
  type Issues,
} from "../events/projection.ts";
import { canMerge, revParse } from "../git/git.ts";
import type { Workshop } from "../workshop.ts";

export const watchTrunk = (workshop: Workshop) =>
  defineWorkflow({
    name: "watchTrunk",
    trigger: cron("* * * * *"),
    concurrency: { onOverlap: "ignore" },
    handler: async (_, { fold, emit }) => {
      const sha = await revParse(workshop.target, workshop.mainBranch);
      if ((await fold(issues)).trunk !== sha)
        await emit(TrunkMoved.create({ sha, at: new Date().toISOString() }));
    },
  });

const gaveUpOn = (issue: Issue, sha: string) => {
  const latest = latestSession(issue);
  return (
    latest?.kind === "rebase" && sessionStatus(latest) === "failed" && issue.mergeCheck?.sha === sha
  );
};

export const checkMerges = (workshop: Workshop) =>
  defineWorkflow({
    name: "checkMerges",
    trigger: [TrunkMoved, StageEnded],
    handler: async (event, { fold, emit, send }) => {
      const only = StageEnded.is(event) ? event.payload : undefined;
      if (only && only.stage !== "commit") return;
      const state: Issues = await fold(issues);
      const candidates = Object.values(state.issues).filter(
        (issue) =>
          issue.status === "open" && issue.branch && (!only || issue.issueNum === only.issueNum),
      );
      for (const issue of candidates) {
        const { branch = "", base = "" } = issue;
        const onto = mergeTarget(state, issue, workshop).branch;
        const [sha, head] = await Promise.all([
          revParse(workshop.target, onto),
          revParse(workshop.target, branch),
        ]);
        if (head === base) continue;
        const mergeable = await canMerge(workshop.target, sha, head);
        const { mergeCheck } = issue;
        if (
          mergeCheck?.sha !== sha ||
          mergeCheck.head !== head ||
          mergeCheck.mergeable !== mergeable
        )
          await emit(
            MergeChecked.create({
              issueNum: issue.issueNum,
              onto,
              sha,
              head,
              mergeable,
              checkedAt: new Date().toISOString(),
            }),
          );
        if (!mergeable && !runningSession(issue) && !gaveUpOn(issue, sha))
          await send(StartSession.create({ issueNum: issue.issueNum, kind: "rebase" }), {
            await: true,
          });
      }
    },
  });
