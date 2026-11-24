import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { testApp, type TestApp } from "../../../testing/test-app.js";
import { local } from "../../config/definitions/api.js";
import { defineBot, type BotThread } from "../definitions/bot.js";
import { chatHandlers } from "../handlers/chat-handlers.js";
import {
  PostBotMessage,
  SendChatMessage,
} from "../../system/commands/stelis-commands.js";
import {
  ChatMessageSent,
  RunStarted,
} from "../../system/events/stelis-events.js";

const threads: (BotThread | undefined)[] = [];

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
        threads.push(session.thread);
        return "helper";
      },
    }),
  ],
};

let app: TestApp;

beforeEach(async () => {
  app = await testApp(config);
});

afterEach(async () => {
  threads.length = 0;
  await app.stop();
});

const posted = async (content: string) => {
  const outcome = await app.send(
    PostBotMessage.create({ bot: "helper", content }),
  );
  expect(outcome.status).toBe("done");
  return outcome.result as { chatId: string; messageId: string };
};

test("posts a bot message at the top level of the bot's latest chat and starts no session", async () => {
  const first = await posted("Issue #1");
  const second = await posted("Issue #2");
  await app.settled();

  expect(second.chatId).toBe(first.chatId);
  expect(
    app.log
      .filter((entry) => ChatMessageSent.is(entry))
      .map((entry) => entry.payload),
  ).toEqual([
    {
      chatId: first.chatId,
      bot: "helper",
      messageId: first.messageId,
      content: "Issue #1",
    },
    {
      chatId: first.chatId,
      bot: "helper",
      messageId: second.messageId,
      content: "Issue #2",
    },
  ]);
  expect(app.log.some((entry) => RunStarted.is(entry))).toBe(false);
  expect(app.sessions.specs).toEqual([]);
});

test("a reply in the thread of a posted message starts a session under that message", async () => {
  const { chatId, messageId } = await posted("Issue #1");

  const outcome = await app.send(
    SendChatMessage.create({
      bot: "helper",
      threadId: messageId,
      content: "What is left?",
    }),
  );
  await app.settled();

  expect(outcome).toMatchObject({ status: "done", result: { chatId } });
  expect(threads).toEqual([
    {
      root: expect.objectContaining({
        messageId,
        from: "bot",
        content: "Issue #1",
      }),
    },
  ]);
});

test("refuses an unknown bot", async () => {
  expect(
    await app.send(PostBotMessage.create({ bot: "nobody", content: "hi" })),
  ).toMatchObject({ status: "rejected" });
});
