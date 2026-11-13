import { randomUUID } from "node:crypto";
import { defineHandler, SendChatMessage, type HandlerContext } from "stelisjs";
import { AskAgent, CreateChunk, MoveChunk, ReturnLines } from "../commands/commands.ts";
import { AgentAsked, ChunkCreated, ChunkMoved, LinesReturned } from "../events/events.ts";
import { reviewProjection, type Chunk, type Review } from "../events/projection.ts";
import { BOT, overlaps, type Range } from "../events/schema.ts";

export async function findReview(
  getState: HandlerContext["getState"],
  reviewId: string,
): Promise<Review> {
  const review = (await getState(reviewProjection)).reviews[reviewId];
  if (!review) {
    throw new Error(`There is no review ${reviewId}.`);
  }
  return review;
}

function findChunk(review: Review, chunkId: string): Chunk {
  const chunk = review.chunks[chunkId];
  if (!chunk) {
    throw new Error(`The review has no chunk ${chunkId}.`);
  }
  return chunk;
}

function question(prompt: string | undefined): string {
  const asked = prompt?.trim();
  if (!asked) {
    throw new Error("Asking the agent needs a question.");
  }
  return asked;
}

export async function messageBot(
  bot: string,
  content: string,
  sendCommand: HandlerContext["sendCommand"],
): Promise<{ chatId: string; messageId: string }> {
  const outcome = await sendCommand(SendChatMessage.create({ bot, content }));
  const { chatId, messageId } = (outcome.result ?? {}) as { chatId?: string; messageId?: string };
  if (outcome.status !== "done" || !chatId || !messageId) {
    throw new Error(outcome.reason ?? `The ${bot} bot did not take the message.`);
  }
  return { chatId, messageId };
}

export async function askAbout(
  review: Review,
  { chunkId, ranges }: { chunkId: string; ranges: Range[] },
  prompt: string,
  { sendCommand, emit }: Pick<HandlerContext, "sendCommand" | "emit">,
): Promise<{ requestId: string }> {
  const requestId = randomUUID();
  const content = JSON.stringify({ chunkId, requestId, repo: review.dir, prompt, ranges });
  const { chatId, messageId } = await messageBot(BOT, content, sendCommand);
  await emit(
    AgentAsked.create({
      reviewId: review.reviewId,
      chunkId,
      requestId,
      prompt,
      chatId,
      messageId,
      askedAt: new Date().toISOString(),
    }),
  );
  return { requestId };
}

export const createChunk = defineHandler({
  trigger: CreateChunk,
  handler: async ({ payload }, context) => {
    const { reviewId, snapshotId, category, ranges, prompt } = payload;
    if (category === "review") {
      throw new Error("A chunk needs a category other than review.");
    }
    if (!ranges.length) {
      throw new Error("A chunk needs at least one range.");
    }
    const asked = category === "agent" ? question(prompt) : undefined;
    const review = await findReview(context.getState, reviewId);
    if (review.snapshot?.snapshotId !== snapshotId) {
      throw new Error("The review has loaded a newer snapshot. Select the lines again.");
    }
    const chunkId = randomUUID();
    await context.emit(ChunkCreated.create({ reviewId, chunkId, snapshotId, category, ranges }));
    if (asked) {
      await askAbout(review, { chunkId, ranges }, asked, context);
    }
    return { chunkId };
  },
});

export const moveChunk = defineHandler({
  trigger: MoveChunk,
  handler: async ({ payload }, context) => {
    const { reviewId, chunkId, category, prompt } = payload;
    const asked = category === "agent" ? question(prompt) : undefined;
    const review = await findReview(context.getState, reviewId);
    const chunk = findChunk(review, chunkId);
    await context.emit(ChunkMoved.create({ reviewId, chunkId, category }));
    if (asked) {
      await askAbout(review, chunk, asked, context);
    }
  },
});

export const returnLines = defineHandler({
  trigger: ReturnLines,
  handler: async ({ payload }, context) => {
    const { reviewId, snapshotId, ranges } = payload;
    const review = await findReview(context.getState, reviewId);
    if (review.snapshot?.snapshotId !== snapshotId) {
      throw new Error("The review has loaded a newer snapshot. Select the lines again.");
    }
    const touched = Object.values(review.chunks).filter(
      (chunk) =>
        chunk.category === "done" &&
        chunk.ranges.some((range) => ranges.some((returned) => overlaps(range, returned))),
    );
    if (!touched.length) {
      throw new Error("None of those lines are done.");
    }
    for (const { chunkId } of touched) {
      await context.emit(LinesReturned.create({ reviewId, chunkId, ranges }));
    }
    return { chunkIds: touched.map(({ chunkId }) => chunkId) };
  },
});

export const askAgent = defineHandler({
  trigger: AskAgent,
  handler: async ({ payload }, context) => {
    const { reviewId, chunkId, prompt } = payload;
    const asked = question(prompt);
    const review = await findReview(context.getState, reviewId);
    return await askAbout(review, findChunk(review, chunkId), asked, context);
  },
});
