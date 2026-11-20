import { defineHandler } from "stelisjs";
import { ReadScreenshot } from "../../commands/commands.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import { screenshotUrl } from "../../screenshots/screenshots.ts";
import { worktreeOf } from "../../workshop.ts";

export default defineHandler({
  trigger: ReadScreenshot,
  handler: async ({ payload: { issueNum, file } }, { getState }) => {
    const { findIssue } = await getState(issueList);
    return { url: await screenshotUrl(worktreeOf(findIssue(issueNum)), file) };
  },
});
