import { randomUUID } from "node:crypto";
import { defineHandler, SendChatMessage, type HandlerContext } from "stelisjs";
import { CreateChunk, MoveChunk, RequestExplanation } from "../commands/commands.ts";
import { ChunkCreated, ChunkMoved, ExplanationRequested } from "../events/events.ts";
import { initial, reviews, type Chunk, type Review } from "../events/projection.ts";
import { BOTS, kindOf } from "../events/schema.ts";

async function findReview(fold: HandlerContext["fold"], reviewId: string): Promise<Review> {
  const review = (await fold(reviews, initial)).reviews[reviewId];
  if (!review) throw new Error(`There is no review ${reviewId}.`);
  return review;
}

function findChunk(review: Review, chunkId: string): Chunk {
  const chunk = review.chunks[chunkId];
  if (!chunk) throw new Error(`The review has no chunk ${chunkId}.`);
  return chunk;
}

export async function requestFor(
  review: Review,
  chunk: Pick<Chunk, "chunkId" | "category">,
  { send, emit }: Pick<HandlerContext, "send" | "emit">,
): Promise<{ requestId: string }> {
  const kind = kindOf(chunk.category);
  if (!kind) throw new Error(`A chunk in ${chunk.category} has nothing to ask a bot.`);
  const requestId = randomUUID();
  const content = JSON.stringify({ chunkId: chunk.chunkId, requestId, repo: review.repo });
  const outcome = await send(SendChatMessage.create({ bot: BOTS[kind], content }), {
    await: true,
  });
  const { chatId, messageId } = (outcome.result ?? {}) as { chatId?: string; messageId?: string };
  if (outcome.status !== "done" || !chatId || !messageId)
    throw new Error(outcome.reason ?? `The ${BOTS[kind]} bot did not take the request.`);
  await emit(
    ExplanationRequested.create({
      reviewId: review.reviewId,
      chunkId: chunk.chunkId,
      requestId,
      kind,
      chatId,
      messageId,
    }),
  );
  return { requestId };
}

export const createChunk = defineHandler({
  trigger: CreateChunk,
  handler: async ({ payload }, context) => {
    const { reviewId, snapshotId, category, ranges } = payload;
    if (category === "review") throw new Error("A chunk needs a category other than review.");
    if (!ranges.length) throw new Error("A chunk needs at least one range.");
    const review = await findReview(context.fold, reviewId);
    if (review.snapshot?.snapshotId !== snapshotId)
      throw new Error("The review has loaded a newer snapshot. Select the lines again.");
    const chunkId = randomUUID();
    await context.emit(ChunkCreated.create({ reviewId, chunkId, snapshotId, category, ranges }));
    if (kindOf(category)) await requestFor(review, { chunkId, category }, context);
    return { chunkId };
  },
});

export const moveChunk = defineHandler({
  trigger: MoveChunk,
  handler: async ({ payload }, context) => {
    const { reviewId, chunkId, category } = payload;
    const review = await findReview(context.fold, reviewId);
    findChunk(review, chunkId);
    await context.emit(ChunkMoved.create({ reviewId, chunkId, category }));
    if (kindOf(category)) await requestFor(review, { chunkId, category }, context);
  },
});

export const requestExplanation = defineHandler({
  trigger: RequestExplanation,
  handler: async ({ payload }, context) => {
    const review = await findReview(context.fold, payload.reviewId);
    return await requestFor(review, findChunk(review, payload.chunkId), context);
  },
});
