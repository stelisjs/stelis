import type { FakeBot } from "stelisjs/testing";
import { ProposeRefactor, RecordExplanation } from "../commands/commands.ts";
import type { AgentRequest } from "../bots/agent.ts";

export const requests = (messages: readonly { content: string }[]): AgentRequest[] =>
  messages.map((message) => JSON.parse(message.content) as AgentRequest);

export const agent: FakeBot = async (session) => {
  for (const { chunkId, requestId, prompt } of requests(session.messages)) {
    if (/refactor/i.test(prompt)) {
      await session.tool(ProposeRefactor, {
        chunkId,
        requestId,
        summary: "Inline the helper.",
        patch: "--- a/src/auth.ts\n+++ b/src/auth.ts\n",
      });
    } else {
      await session.tool(RecordExplanation, { chunkId, requestId, body: `Explains ${chunkId}.` });
    }
  }
};
