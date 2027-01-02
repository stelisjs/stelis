import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { testApp, type TestApp } from "../../../testing/test-app.js";
import { local } from "../../config/definitions/api.js";
import type { BotSession } from "../definitions/bot.js";
import { channelHandlers } from "../handlers/chat-handlers.js";
import { chatProjection } from "../projections/chat-projection.js";
import {
  PostBotMessage,
  SendChannelMessage,
} from "../../system/commands/stelis-commands.js";
import {
  BotCreated,
  ChannelMessageSent,
  RunStarted,
} from "../../system/events/stelis-events.js";

const sessions: BotSession[] = [];

const config = {
  api: local({ db: "postgres://unused" }),
  events: {},
  commands: {},
  handlers: [...channelHandlers],
  botTemplates: [
    {
      name: "helper",
      configurable: {},
      newSession: (session: BotSession) => {
        sessions.push(session);
        return "helper";
      },
    },
  ],
  seedData: [
    BotCreated.create({
      id: "helper",
      name: "Helper",
      template: "helper",
      config: {},
    }),
  ],
};

let app: TestApp;

beforeEach(async () => {
  app = await testApp(config);
});

afterEach(async () => {
  sessions.length = 0;
  await app.stop();
});

const posted = async (content: string) => {
  const outcome = await app.send(
    PostBotMessage.create({ bot: "helper", content }),
  );
  expect(outcome.status).toBe("done");
  return outcome.result as { channelId: string; messageId: string };
};

test("posts a bot message at the top level of the bot's direct message and starts no session", async () => {
  const first = await posted("Issue #1");
  const second = await posted("Issue #2");
  await app.settled();

  expect(second.channelId).toBe(first.channelId);
  expect(
    app.log
      .filter((entry) => ChannelMessageSent.is(entry))
      .map((entry) => entry.payload),
  ).toEqual([
    {
      channelId: first.channelId,
      authorId: "helper",
      messageId: first.messageId,
      content: "Issue #1",
      mentions: [],
    },
    {
      channelId: first.channelId,
      authorId: "helper",
      messageId: second.messageId,
      content: "Issue #2",
      mentions: [],
    },
  ]);
  expect(app.log.some((entry) => RunStarted.is(entry))).toBe(false);
  expect(app.sessions.specs).toEqual([]);
});

test("a reply to a posted message lands in its channel and starts a session that sees the message it quotes", async () => {
  const { channelId, messageId } = await posted("Issue #1");

  const outcome = await app.send(
    SendChannelMessage.create({
      replyTo: messageId,
      content: "What is left?",
    }),
  );
  await app.settled();

  expect(outcome).toMatchObject({ status: "done", result: { channelId } });
  expect(sessions).toEqual([expect.objectContaining({ channelId })]);
  expect(sessions[0]!.prompt).toContain(
    `from:user (message "${outcome.result!["messageId"]}") What is left?\n        in reply to from:helper Issue #1`,
  );
});

test("refuses an unknown bot", async () => {
  expect(
    await app.send(PostBotMessage.create({ bot: "nobody", content: "hi" })),
  ).toMatchObject({ status: "rejected" });
});

test("a posted message carries its data to the chat, and its text to the bot's next session", async () => {
  const data = { widget: "files" };
  const outcome = await app.send(
    PostBotMessage.create({
      bot: "helper",
      content: "Which files should I read?",
      data,
    }),
  );
  const { channelId, messageId } = outcome.result as {
    channelId: string;
    messageId: string;
  };
  expect(app.state(chatProjection).chats[channelId]).toEqual([
    {
      id: messageId,
      from: "bot",
      authorId: "helper",
      text: "Which files should I read?",
      data,
    },
  ]);

  await app.send(SendChannelMessage.create({ channelId, content: "All" }));
  await app.settled();

  expect(sessions[0]!.prompt).toContain(
    "from:helper Which files should I read?",
  );
});
