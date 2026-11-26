import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { testApp, type TestApp } from "../../../testing/test-app.js";
import { local } from "../../config/definitions/api.js";
import { defineBot, type BotChatMessage } from "../definitions/bot.js";
import { chatHandlers } from "../handlers/chat-handlers.js";
import { chatProjection } from "../projections/chat-projection.js";
import {
  PostBotMessage,
  PostSystemMessage,
  SendChatMessage,
} from "../../system/commands/stelis-commands.js";
import {
  ChatMessageSent,
  ChatSystemMessagePosted,
  RunStarted,
} from "../../system/events/stelis-events.js";

const earlier: BotChatMessage[][] = [];

const config = {
  api: local({ db: "postgres://unused" }),
  events: {},
  commands: {},
  handlers: [...chatHandlers],
  bots: [
    defineBot({
      id: "helper",
      name: "Helper",
      newSession: (session) => {
        earlier.push(session.getMessages({ withinMs: 60_000 }));
        return "helper";
      },
    }),
  ],
};

let app: TestApp;
let chatId: string;
let threadId: string;

beforeEach(async () => {
  app = await testApp(config);
  const outcome = await app.send(
    PostBotMessage.create({ bot: "helper", content: "Issue #1" }),
  );
  ({ chatId, messageId: threadId } = outcome.result as {
    chatId: string;
    messageId: string;
  });
});

afterEach(async () => {
  earlier.length = 0;
  await app.stop();
});

const data = { stage: "Implement", status: "started" };

const posted = async () => {
  const outcome = await app.send(
    PostSystemMessage.create({
      chatId,
      threadId,
      content: "Implement started",
      data,
    }),
  );
  expect(outcome.status).toBe("done");
  return (outcome.result as { messageId: string }).messageId;
};

test("posts a system message with its data in a thread and starts no session", async () => {
  const messageId = await posted();
  await app.settled();

  expect(
    app.log.find((entry) => ChatSystemMessagePosted.is(entry))?.payload,
  ).toEqual({
    chatId,
    bot: "helper",
    messageId,
    threadId,
    content: "Implement started",
    data,
  });
  expect(app.log.filter((entry) => ChatMessageSent.is(entry))).toHaveLength(1);
  expect(app.state(chatProjection).chats[chatId]).toEqual([
    { id: threadId, from: "bot", text: "Issue #1" },
    {
      id: messageId,
      from: "system",
      text: "Implement started",
      data,
      threadId,
    },
  ]);
  expect(app.log.some((entry) => RunStarted.is(entry))).toBe(false);
  expect(app.sessions.specs).toEqual([]);
});

test("a session started by a later user message reads the system message as from the system", async () => {
  const messageId = await posted();

  await app.send(
    SendChatMessage.create({
      bot: "helper",
      threadId,
      content: "What is left?",
    }),
  );
  await app.settled();

  expect(earlier).toEqual([
    [
      expect.objectContaining({ messageId: threadId, from: "bot" }),
      expect.objectContaining({
        messageId,
        from: "system",
        content: "Implement started",
        data,
      }),
      expect.objectContaining({ from: "user", content: "What is left?" }),
    ],
  ]);
});

test("refuses to post in the thread of a message the chat does not have", async () => {
  expect(
    await app.send(
      PostSystemMessage.create({
        chatId,
        threadId: "missing",
        content: "Implement started",
      }),
    ),
  ).toMatchObject({ status: "rejected" });
});

test("refuses to post in a chat that does not exist", async () => {
  expect(
    await app.send(
      PostSystemMessage.create({ chatId: "missing", content: "Hello" }),
    ),
  ).toMatchObject({ status: "rejected" });
});
