import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { z } from "zod";
import { testApp, type TestApp } from "../../../testing/test-app.js";
import { local } from "../../config/definitions/api.js";
import { defineBot } from "../../bots/definitions/bot.js";
import { channelHandlers } from "../../bots/handlers/chat-handlers.js";
import { command } from "../../eventsourcing/definitions/command.js";
import { SendChannelMessage } from "../../system/commands/stelis-commands.js";
import { defineHandler } from "../definitions/reaction.js";

const Note = command("Note", z.object({ text: z.string() }));

const senders: (string | undefined)[] = [];

const config = {
  api: local({ db: "postgres://unused" }),
  events: {},
  mcp: { tools: [Note] },
  commands: { Note },
  handlers: [
    ...channelHandlers,
    defineHandler({
      trigger: Note,
      handler: async (_command, ctx) => {
        senders.push(ctx.bot);
      },
    }),
  ],
  bots: [
    defineBot({
      id: "scout",
      name: "Scout",
      newSession: "scout",
      mcpTools: [Note],
    }),
  ],
};

let app: TestApp;

beforeEach(async () => {
  app = await testApp(config, {
    bots: {
      scout: async (session) => {
        await session.tool(Note, { text: "found one" });
      },
    },
  });
});

afterEach(async () => {
  senders.length = 0;
  await app.stop();
});

test("a handler reads the Bot whose session sent its command through a tool", async () => {
  await app.send(SendChannelMessage.create({ bot: "scout", content: "look" }));
  await app.settled();

  expect(senders).toEqual(["scout"]);
});

test("a handler reads no Bot for a command no Bot sent", async () => {
  await app.send(Note.create({ text: "by hand" }));

  expect(senders).toEqual([undefined]);
});
