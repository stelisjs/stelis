import { defineHandler } from "stelisjs";
import { UpsertMarkdown } from "../../commands/commands.ts";
import { MarkdownUpserted } from "../../events/events.ts";
import { readIssue } from "../../projections/issueProjection.ts";
import { documentOf } from "../../projections/issuesSelectors.ts";
import { checkIfIssueIsReady, sketchesDrawnIn } from "../../workshop.ts";

export default defineHandler({
  trigger: UpsertMarkdown,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ payload }, { getState, emit }) => {
    const { issueNum, markdown } = payload;
    const issue = await readIssue(getState, issueNum);
    checkIfIssueIsReady(issue);
    const saved = { ...documentOf(issue)?.sketches, ...payload.sketches };
    const sketches = sketchesDrawnIn(markdown, saved);
    await emit(MarkdownUpserted.create({ issueNum, markdown, sketches }));
  },
});
