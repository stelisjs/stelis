import { defineHandler, type HandlerContext } from "stelisjs";
import { ProposeRefactor, RecordExplanation } from "../commands/commands.ts";
import { ExplanationRecorded, RefactorProposed } from "../events/events.ts";
import { findChunk, reviewProjection } from "../events/projection.ts";

async function located(getState: HandlerContext["getState"], chunkId: string) {
  const found = findChunk(await getState(reviewProjection), chunkId);
  if (!found) {
    throw new Error(`There is no chunk ${chunkId}. Use the chunkId from the request.`);
  }
  return found;
}

async function askedRequest(
  getState: HandlerContext["getState"],
  chunkId: string,
  requestId: string,
) {
  const { review, chunk } = await located(getState, chunkId);
  if (!chunk.requests.some((request) => request.requestId === requestId)) {
    throw new Error(`Chunk ${chunkId} has no request ${requestId}.`);
  }
  return { reviewId: review.reviewId, chunkId, requestId };
}

export const recordExplanation = defineHandler({
  trigger: RecordExplanation,
  handler: async ({ payload }, { getState, emit }) => {
    const { chunkId, requestId, body } = payload;
    const key = await askedRequest(getState, chunkId, requestId);
    await emit(ExplanationRecorded.create({ ...key, body }));
    return { recorded: requestId };
  },
});

export const proposeRefactor = defineHandler({
  trigger: ProposeRefactor,
  handler: async ({ payload }, { getState, emit }) => {
    const { chunkId, requestId, summary, patch } = payload;
    const key = await askedRequest(getState, chunkId, requestId);
    await emit(RefactorProposed.create({ ...key, summary, patch }));
    return { proposed: requestId };
  },
});
