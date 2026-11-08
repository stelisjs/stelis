import { cron, defineWorkflow } from "stelisjs";
import { IssueRebased, MergeChecked, StageEnded, TrunkMoved } from "../events/events.ts";
import { issues, type Issues } from "../events/projection.ts";
import { canMerge, revParse } from "../git/git.ts";
import { workshop } from "../project.config.ts";

export const watchTrunk = defineWorkflow({
  name: "watchTrunk",
  trigger: cron("* * * * *"),
  concurrency: { onOverlap: "ignore" },
  handler: async (_, { fold, emit }) => {
    const sha = await revParse(workshop.target, workshop.mainBranch);
    if ((await fold(issues)).trunk !== sha)
      await emit(TrunkMoved.create({ sha, at: new Date().toISOString() }));
  },
});

export const checkMerges = defineWorkflow({
  name: "checkMerges",
  trigger: [TrunkMoved, StageEnded, IssueRebased],
  handler: async (event, { fold, emit }) => {
    if (StageEnded.is(event) && event.payload.stage !== "commit") return;
    const only =
      StageEnded.is(event) || IssueRebased.is(event) ? event.payload.issueNum : undefined;
    const state: Issues = await fold(issues);
    const candidates = Object.values(state.issues).filter(
      (issue) =>
        issue.status === "open" && issue.branch && (only === undefined || issue.issueNum === only),
    );
    for (const issue of candidates) {
      const { branch = "", base = "" } = issue;
      const onto = workshop.mainBranch;
      const [sha, head] = await Promise.all([
        revParse(workshop.target, onto),
        revParse(workshop.target, branch),
      ]);
      if (head === base) continue;
      const mergeable = await canMerge(workshop.target, sha, head);
      const { mergeCheck } = issue;
      if (mergeCheck?.sha !== sha || mergeCheck.head !== head || mergeCheck.mergeable !== mergeable)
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
    }
  },
});
