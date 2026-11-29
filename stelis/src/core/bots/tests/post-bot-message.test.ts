import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { testApp, type TestApp } from "../../../testing/test-app.js";
import { local } from "../../config/definitions/api.js";
import { defineBot, type BotSession } from "../definitions/bot.js";
import { channelHandlers } from "../handlers/chat-handlers.js";
import {
  PostBotMessage,
  SendChannelMessage,
} from "../../system/commands/stelis-commands.js";
import {
  ChannelMessageSent,
  RunStarted,
} from "../../system/events/stelis-events.js";

const sessions: BotSession[] = [];

const config = {
  api: local({ db: "postgres://unused" }),
  events: {},
  commands: {},
  handlers: [...channelHandlers],
  bots: [
    defineBot({
      id: "helper",
      name: "Helper",
      newSession: (session) => {
        sessions.push(session);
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

test("a reply in the thread of a posted message starts a session under that message", async () => {
  const { channelId, messageId } = await posted("Issue #1");

  const outcome = await app.send(
    SendChannelMessage.create({
      threadId: messageId,
      content: "What is left?",
    }),
  );
  await app.settled();

  expect(outcome).toMatchObject({ status: "done", result: { channelId } });
  expect(sessions).toEqual([
    expect.objectContaining({ channelId, threadId: messageId }),
  ]);
  expect(sessions[0]!.prompt).toContain(
    `message history for thread ${messageId} (capped at 5kb)\n    from:helper Issue #1`,
  );
});

test("refuses an unknown bot", async () => {
  expect(
    await app.send(PostBotMessage.create({ bot: "nobody", content: "hi" })),
  ).toMatchObject({ status: "rejected" });
});
