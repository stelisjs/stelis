import { defineHandler } from "stelisjs";
import { ReadMergeCheck } from "../../commands/commands.ts";
import { issues } from "../../events/projection.ts";
import { canMerge, revParse } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";

export default defineHandler({
  trigger: ReadMergeCheck,
  handler: async ({ payload }, { getState }) => {
    const { findIssue } = await getState(issues);
    const { branch } = findIssue(payload.issueNum);
    if (!branch) throw new Error("The issue has no branch yet.");
    const onto = workshop.mainBranch;
    const [sha, head] = await Promise.all([
      revParse(workshop.target, onto),
      revParse(workshop.target, branch),
    ]);
    return { onto, sha, head, mergeable: await canMerge(workshop.target, sha, head) };
  },
});
