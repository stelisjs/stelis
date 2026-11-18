import { defineHandler } from "stelisjs";
import { ReadScreenshots } from "../../commands/commands.ts";
import { issues } from "../../projections/issuesProjection.ts";
import { screenshotsIn } from "../../screenshots/screenshots.ts";

export default defineHandler({
  trigger: ReadScreenshots,
  handler: async ({ payload }, { getState }) => {
    const { findIssue } = await getState(issues);
    const { worktree } = findIssue(payload.issueNum);
    return { scenarios: worktree ? await screenshotsIn(worktree) : [] };
  },
});
