import { defineHandler } from "stelisjs";
import { AddSlide } from "../../commands/commands.ts";
import { SlideAdded } from "../../events/events.ts";
import { readIssue } from "../../projections/issueProjection.ts";
import { checkIfIssueIsReady } from "../../workshop.ts";

export default defineHandler({
  trigger: AddSlide,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ payload }, { getState, emit }) => {
    const issue = await readIssue(getState, payload.issueNum);
    checkIfIssueIsReady(issue);
    const last = issue.slides.length + 1;
    const slide = payload.slide ?? last;
    if (slide > last) {
      throw new Error(
        `The sketch has ${issue.slides.length} slides; a new one goes at ${last} or before.`,
      );
    }
    await emit(SlideAdded.create({ ...payload, slide }));
    return { slide };
  },
});
