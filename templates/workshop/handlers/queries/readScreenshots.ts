import { defineHandler } from "stelisjs";
import { ReadScreenshots } from "../../commands/commands.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import { screenshotsIn } from "../../screenshots/screenshots.ts";

export default defineHandler({
  trigger: ReadScreenshots,
  handler: async ({ payload }, { getState }) => {
    const { findIssue } = await getState(issueList);
    const { worktree } = findIssue(payload.issueNum);
    return { scenarios: worktree ? await screenshotsIn(worktree) : [] };
  },
});
