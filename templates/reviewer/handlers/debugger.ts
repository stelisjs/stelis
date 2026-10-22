import { randomUUID } from "node:crypto";
import { defineHandler } from "stelisjs";
import { AddBreakpoint, CreateDebugGuide } from "../commands/commands.ts";
import { BreakpointAdded, GuideCreated } from "../events/events.ts";
import type { Review } from "../events/projection.ts";
import { variablePattern, type Breakpoint } from "../events/schema.ts";
import { loadedReview, openGuide } from "./guide.ts";
import { readRunningFile } from "./source.ts";

async function checkBreakpoint(review: Review, { file, line, variables }: Breakpoint) {
  const text = await readRunningFile(review, file);
  const lines = text.split("\n").length;
  if (line > lines) throw new Error(`${file} has ${lines} lines, so there is no line ${line}.`);
  for (const { name } of variables)
    if (!variablePattern([name]).test(text))
      throw new Error(
        `${file} never mentions ${name}. Name variables as the code at the breakpoint writes them.`,
      );
}

export const createDebugGuide = defineHandler({
  trigger: CreateDebugGuide,
  handler: async ({ payload, runId, correlationId }, { fold, emit }) => {
    if (!runId)
      throw new Error("CreateDebugGuide starts a session for the bot session that calls it.");
    const { reviewId, title, scenario } = payload;
    const { snapshot } = await loadedReview(fold, reviewId);
    const guideId = randomUUID();
    await emit(
      GuideCreated.create({
        reviewId,
        guideId,
        snapshotId: snapshot.snapshotId,
        kind: "debug",
        title,
        scenario,
        chatId: correlationId,
        runId,
        createdAt: new Date().toISOString(),
      }),
    );
    return { guideId };
  },
});

export const addBreakpoint = defineHandler({
  trigger: AddBreakpoint,
  handler: async ({ payload }, { fold, emit }) => {
    const { guideId, title, body, breakpoint } = payload;
    const { review, key } = await openGuide(fold, guideId, "debug");
    await checkBreakpoint(review, breakpoint);
    await emit(BreakpointAdded.create({ ...key, title, body, breakpoint }));
    return { added: title };
  },
});
