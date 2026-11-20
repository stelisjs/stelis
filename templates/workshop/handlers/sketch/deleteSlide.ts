import { defineHandler } from "stelisjs";
import { DeleteSlide } from "../../commands/commands.ts";
import { SlideDeleted } from "../../events/events.ts";
import { readIssue } from "../../projections/issueProjection.ts";
import { checkIfIssueIsReady, checkIfSlideExists } from "../../workshop.ts";

export default defineHandler({
  trigger: DeleteSlide,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ payload }, { getState, emit }) => {
    const issue = await readIssue(getState, payload.issueNum);
    checkIfIssueIsReady(issue);
    checkIfSlideExists(issue, payload.slide);
    await emit(SlideDeleted.create(payload));
  },
});
