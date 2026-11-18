import { defineHandler } from "stelisjs";
import { ReadScreenshot } from "../../commands/commands.ts";
import { issues } from "../../projections/issuesProjection.ts";
import { screenshotUrl } from "../../screenshots/screenshots.ts";
import { worktreeOf } from "../../workshop.ts";

export default defineHandler({
  trigger: ReadScreenshot,
  handler: async ({ payload: { issueNum, file } }, { getState }) => {
    const { findIssue } = await getState(issues);
    return { url: await screenshotUrl(worktreeOf(findIssue(issueNum)), file) };
  },
});
