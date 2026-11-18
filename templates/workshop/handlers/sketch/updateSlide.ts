import { defineHandler } from "stelisjs";
import { UpdateSlide } from "../../commands/commands.ts";
import { SlideUpdated } from "../../events/events.ts";
import { issues } from "../../projections/issuesProjection.ts";
import { checkIfIssueIsReady, checkIfSlideExists } from "../../workshop.ts";

export default defineHandler({
  trigger: UpdateSlide,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ payload }, { getState, emit }) => {
    const { findIssue } = await getState(issues);
    const issue = findIssue(payload.issueNum);
    checkIfIssueIsReady(issue);
    checkIfSlideExists(issue, payload.slide);
    await emit(SlideUpdated.create(payload));
  },
});
