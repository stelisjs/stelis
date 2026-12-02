import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { testApp, type TestApp } from "../../../testing/test-app.js";
import { local } from "../../config/definitions/api.js";
import { defineBot } from "../definitions/bot.js";
import { channelHandlers } from "../handlers/chat-handlers.js";
import { chatProjection } from "../projections/chat-projection.js";
import {
  PostBotMessage,
  PostSystemMessage,
  SendChannelMessage,
} from "../../system/commands/stelis-commands.js";
import {
  ChannelMessageSent,
  ChannelSystemMessagePosted,
  RunStarted,
} from "../../system/events/stelis-events.js";

const prompts: string[] = [];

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
        prompts.push(session.prompt);
        return "helper";
      },
    }),
    defineBot({
      id: "reviewer",
      name: "Reviewer",
      newSession: () => "reviewer",
    }),
  ],
};

let app: TestApp;
let channelId: string;
let threadId: string;

beforeEach(async () => {
  app = await testApp(config);
  const outcome = await app.send(
    PostBotMessage.create({ bot: "helper", content: "Issue #1" }),
  );
  ({ channelId, messageId: threadId } = outcome.result as {
    channelId: string;
    messageId: string;
  });
});

afterEach(async () => {
  prompts.length = 0;
  await app.stop();
});

const data = { stage: "Implement", status: "started" };

const posted = async () => {
  const outcome = await app.send(
    PostSystemMessage.create({
      channelId,
      threadId,
      content: "Implement started",
      data,
    }),
  );
  expect(outcome.status).toBe("done");
  return (outcome.result as { messageId: string }).messageId;
};

test("posts a system message with its data in a thread and, without mentions, starts no session", async () => {
  const messageId = await posted();
  await app.settled();

  expect(
    app.log.find((entry) => ChannelSystemMessagePosted.is(entry))?.payload,
  ).toEqual({
    channelId,
    messageId,
    threadId,
    content: "Implement started",
    mentions: [],
    data,
  });
  expect(app.log.filter((entry) => ChannelMessageSent.is(entry))).toHaveLength(
    1,
  );
  expect(app.state(chatProjection).chats[channelId]).toEqual([
    { id: threadId, from: "bot", authorId: "helper", text: "Issue #1" },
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

test("a session started by a later user message reads the system message in the thread's history", async () => {
  await posted();

  await app.send(
    SendChannelMessage.create({
      threadId,
      content: "What is left?",
    }),
  );
  await app.settled();

  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain(
    `new messages in channel ${channelId}, thread ${threadId}\n    from:user What is left?\n\nmessage history for thread ${threadId} (capped at 5kb)\n    from:helper Issue #1\n    from:system Implement started`,
  );
});

test("refuses to post in the thread of a message the channel does not have", async () => {
  expect(
    await app.send(
      PostSystemMessage.create({
        channelId,
        threadId: "missing",
        content: "Implement started",
      }),
    ),
  ).toMatchObject({ status: "rejected" });
});

test("refuses to post in a channel that does not exist", async () => {
  expect(
    await app.send(
      PostSystemMessage.create({ channelId: "missing", content: "Hello" }),
    ),
  ).toMatchObject({ status: "rejected" });
});

test("a system message notifies the bot it mentions", async () => {
  const outcome = await app.send(
    PostSystemMessage.create({
      channelId,
      threadId,
      content: "Lint failed",
      mentions: ["helper"],
    }),
  );
  await app.settled();

  expect(outcome.status).toBe("done");
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain(
    `you have been mentioned in channel ${channelId}, thread ${threadId}\n    from:system Lint failed`,
  );
});

test("refuses a system message that mentions a bot not subscribed to the channel", async () => {
  const outcome = await app.send(
    PostSystemMessage.create({
      channelId,
      threadId,
      content: "Lint failed",
      mentions: ["reviewer"],
    }),
  );
  await app.settled();

  expect(outcome).toMatchObject({ status: "rejected" });
  expect(app.log.some((entry) => ChannelSystemMessagePosted.is(entry))).toBe(
    false,
  );
  expect(app.sessions.specs).toEqual([]);
});

test("a system message for a bot that mentions it starts the bot's session in its direct message", async () => {
  const outcome = await app.send(
    PostSystemMessage.create({
      bot: "reviewer",
      content: "Check the new ads",
      mentions: ["reviewer"],
    }),
  );
  await app.settled();

  expect(outcome.status).toBe("done");
  const { channelId: direct } = outcome.result as { channelId: string };
  expect(direct).not.toBe(channelId);
  expect(app.state(chatProjection).direct["reviewer"]).toBe(direct);
  const started = app.log.find((entry) => RunStarted.is(entry));
  expect(started?.payload.tags).toMatchObject({
    bot: "reviewer",
    channelId: direct,
  });
  expect(started?.payload.tags).not.toHaveProperty("threadId");
});

test("refuses a system message with neither a channel nor a bot", async () => {
  expect(
    await app.send(PostSystemMessage.create({ content: "Hello" })),
  ).toMatchObject({ status: "rejected" });
});
