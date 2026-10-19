import { defineHandler, type HandlerContext } from "stelisjs";
import { ProposeRefactor, ReadChunk, RecordExplanation } from "../commands/commands.ts";
import { ExplanationRecorded, RefactorProposed } from "../events/events.ts";
import { findChunk, reviewProjection } from "../events/projection.ts";

async function located(fold: HandlerContext["fold"], chunkId: string) {
  const found = findChunk(await fold(reviewProjection), chunkId);
  if (!found) throw new Error(`There is no chunk ${chunkId}. Use the chunkId from the request.`);
  return found;
}

async function askedRequest(fold: HandlerContext["fold"], chunkId: string, requestId: string) {
  const { review, chunk } = await located(fold, chunkId);
  if (!chunk.requests.some((request) => request.requestId === requestId))
    throw new Error(`Chunk ${chunkId} has no request ${requestId}.`);
  return { reviewId: review.reviewId, chunkId, requestId };
}

export const readChunk = defineHandler({
  trigger: ReadChunk,
  handler: async ({ payload }, { fold }) => {
    const { review, chunk } = await located(fold, payload.chunkId);
    return {
      repo: review.repo,
      mode: review.mode,
      refs: review.refs,
      prompt: chunk.requests.at(-1)?.prompt,
      ranges: chunk.ranges,
    };
  },
});

export const recordExplanation = defineHandler({
  trigger: RecordExplanation,
  handler: async ({ payload }, { fold, emit }) => {
    const { chunkId, requestId, body } = payload;
    const key = await askedRequest(fold, chunkId, requestId);
    await emit(ExplanationRecorded.create({ ...key, body }));
    return { recorded: requestId };
  },
});

export const proposeRefactor = defineHandler({
  trigger: ProposeRefactor,
  handler: async ({ payload }, { fold, emit }) => {
    const { chunkId, requestId, summary, patch } = payload;
    const key = await askedRequest(fold, chunkId, requestId);
    await emit(RefactorProposed.create({ ...key, summary, patch }));
    return { proposed: requestId };
  },
});
