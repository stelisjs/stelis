import type { FakeBot } from "stelisjs/testing";
import { ProposeRefactor, ReadChunk, RecordExplanation } from "../commands/commands.ts";
import type { ReviewRequest } from "../bots/shared.ts";

export const requests = (messages: readonly { content: string }[]): ReviewRequest[] =>
  messages.map((message) => JSON.parse(message.content) as ReviewRequest);

export const explainer: FakeBot = async (session) => {
  for (const { chunkId, requestId } of requests(session.messages)) {
    await session.tool(ReadChunk, { chunkId });
    await session.tool(RecordExplanation, { chunkId, requestId, body: `Explains ${chunkId}.` });
  }
};

export const refactorer: FakeBot = async (session) => {
  for (const { chunkId, requestId } of requests(session.messages)) {
    await session.tool(ReadChunk, { chunkId });
    await session.tool(ProposeRefactor, {
      chunkId,
      requestId,
      summary: "Inline the helper.",
      patch: "--- a/src/auth.ts\n+++ b/src/auth.ts\n",
    });
  }
};
