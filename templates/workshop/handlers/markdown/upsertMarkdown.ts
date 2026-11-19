import { defineHandler } from "stelisjs";
import { UpsertMarkdown } from "../../commands/commands.ts";
import { MarkdownUpserted } from "../../events/events.ts";
import { issues } from "../../projections/issuesProjection.ts";
import { documentOf } from "../../projections/issuesSelectors.ts";
import { checkIfIssueIsReady, checkIfSketchesResolve, sketchNamesIn } from "../../workshop.ts";

export default defineHandler({
  trigger: UpsertMarkdown,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ payload }, { getState, emit }) => {
    const { issueNum, markdown } = payload;
    const { findIssue } = await getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const saved = { ...documentOf(issue)?.sketches, ...payload.sketches };
    checkIfSketchesResolve(markdown, saved);
    const drawn = new Set(sketchNamesIn(markdown));
    const sketches = Object.fromEntries(Object.entries(saved).filter(([name]) => drawn.has(name)));
    await emit(MarkdownUpserted.create({ issueNum, markdown, sketches }));
  },
});
