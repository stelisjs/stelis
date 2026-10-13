import { defineHandler, type HandlerContext } from "stelisjs";
import { ProposeRefactor, ReadChunk, RecordExplanation } from "../commands/commands.ts";
import { ExplanationRecorded, RefactorProposed } from "../events/events.ts";
import { findChunk, initial, reviews } from "../events/projection.ts";
import type { RequestKind } from "../events/schema.ts";

async function located(fold: HandlerContext["fold"], chunkId: string) {
  const found = findChunk(await fold(reviews, initial), chunkId);
  if (!found) throw new Error(`There is no chunk ${chunkId}. Use the chunkId from the request.`);
  return found;
}

async function pendingRequest(
  fold: HandlerContext["fold"],
  chunkId: string,
  requestId: string,
  kind: RequestKind,
) {
  const { review, chunk } = await located(fold, chunkId);
  const request = chunk.requests.find((candidate) => candidate.requestId === requestId);
  if (!request) throw new Error(`Chunk ${chunkId} has no request ${requestId}.`);
  if (request.kind !== kind) throw new Error(`Request ${requestId} asks for a ${request.kind}.`);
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
      kind: chunk.requests.at(-1)?.kind ?? chunk.category,
      ranges: chunk.ranges,
    };
  },
});

export const recordExplanation = defineHandler({
  trigger: RecordExplanation,
  handler: async ({ payload }, { fold, emit }) => {
    const { chunkId, requestId, body } = payload;
    const key = await pendingRequest(fold, chunkId, requestId, "explain");
    await emit(ExplanationRecorded.create({ ...key, body }));
    return { recorded: requestId };
  },
});

export const proposeRefactor = defineHandler({
  trigger: ProposeRefactor,
  handler: async ({ payload }, { fold, emit }) => {
    const { chunkId, requestId, summary, patch } = payload;
    const key = await pendingRequest(fold, chunkId, requestId, "refactor");
    await emit(RefactorProposed.create({ ...key, summary, patch }));
    return { proposed: requestId };
  },
});
