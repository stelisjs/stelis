import { defineHandler } from "stelisjs";
import { UpdateSlide } from "../../commands/commands.ts";
import { SlideUpdated } from "../../events/events.ts";
import { readIssue } from "../../projections/issueProjection.ts";
import { checkIfIssueIsReady, checkIfSlideExists } from "../../workshop.ts";

export default defineHandler({
  trigger: UpdateSlide,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ payload }, { getState, emit }) => {
    const issue = await readIssue(getState, payload.issueNum);
    checkIfIssueIsReady(issue);
    checkIfSlideExists(issue, payload.slide);
    await emit(SlideUpdated.create(payload));
  },
});
