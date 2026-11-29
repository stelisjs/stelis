import { MemoryStore } from "stelisjs/testing";
import { expect, test, vi } from "vite-plus/test";
import { MemoryAttachmentStore } from "../../../stelis/src/testing/memory-attachment-store.js";
import { defineBot } from "../../../stelis/src/core/bots/definitions/bot.js";
import { ChannelBoard } from "../../../stelis/src/core/bots/services/channel-board.js";
import {
  ChatService,
  type ChatSessions,
} from "../../../stelis/src/core/bots/services/chat-service.js";
import { sendBotReplyHandler } from "../../../stelis/src/core/bots/handlers/chat-handlers.js";
import { buildCommandRegistry } from "../../../stelis/src/core/eventsourcing/definitions/command.js";
import { buildEventRegistry } from "../../../stelis/src/core/eventsourcing/definitions/event.js";
import { EventLog } from "../../../stelis/src/core/eventsourcing/services/event-log.js";
import {
  ChannelMessageSent,
  ProcessManagerSucceeded,
  stelisEvents,
} from "../../../stelis/src/core/system/events/stelis-events.js";
import { stelisCommands } from "../../../stelis/src/core/system/commands/stelis-commands.js";
import { ReactionRouter } from "../../../stelis/src/core/runs/services/reaction-router.js";
import { BOT_SESSION_RUN_TYPE } from "../../../stelis/src/core/system/definitions/stelis-runs.js";
import type { RunState } from "../../../stelis/src/core/runs/projections/run-fold.js";
import { createDiscordPlugin, SettingsChanged } from "../config.js";

test.each([
  { reply: undefined, posted: "Session finished" },
  { reply: "Here is the answer", posted: "Here is the answer" },
  { reply: "x".repeat(2001), posted: undefined },
])(
  "ending a session sends the bot's channel message to the reply channel: %o",
  async ({ reply, posted }) => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(async () =>
        Response.json({
          id: "100",
          channel_id: "42",
          author: { id: "7", bot: true },
          content: posted,
          timestamp: "2026-10-04T10:00:00Z",
        }),
      );
    vi.stubGlobal("fetch", fetch);
    const plugin = createDiscordPlugin({ token: "test-token" });
    const log = new EventLog({
      store: new MemoryStore(),
      registry: buildEventRegistry({ ...stelisEvents, ...plugin.events }),
      commands: buildCommandRegistry({ ...stelisCommands, ...plugin.commands }),
    });
    await log.append(
      {
        type: SettingsChanged.name,
        payload: { bot: "helper", replyChannelId: "42" },
      },
      { origin: "seedData" },
    );
    const board = new ChannelBoard({ log });
    let running: string | undefined = "session";
    let channelId: string;
    const sessions: ChatSessions = {
      received: vi.fn(),
      stopSession: () => false,
      done: () => {
        running = undefined;
        return true;
      },
      status: () => ({ running, queued: 0 }),
      activity: () => false,
      session: () =>
        running === undefined
          ? undefined
          : { runId: "session", channelId, bot: "helper", lastMessageId: "" },
      onChange: () => () => {},
    };
    const router = new ReactionRouter({
      log,
      processManagers: { sendReplies: plugin.processManagers.sendReplies! },
      handlers: [...plugin.handlers, sendBotReplyHandler],
      host: {
        get chats() {
          return service;
        },
      },
      executor: {
        run: async () => {
          throw new Error("No steps expected");
        },
        kill: async () => {},
      },
    });
    const service: ChatService = new ChatService({
      log,
      board,
      bots: [defineBot({ id: "helper", name: "Helper", newSession: "true" })],
      sessions,
      runBoard: {
        get: (runId) =>
          ({
            runId,
            runType: BOT_SESSION_RUN_TYPE,
            tags: { bot: "helper", channelId },
          }) as unknown as RunState,
        all: () => [],
        onChange: () => () => {},
      },
      router,
      attachments: new MemoryAttachmentStore(),
      sessionFinishedDelayMs: 0,
    });
    try {
      await board.start();
      await router.start();
      service.start();
      ({ channelId } = await service.open("helper"));
      if (reply) {
        await service.reply("session", reply);
        await expect.poll(() => service.messages(channelId)).toHaveLength(1);
      }
      expect(await service.done("session")).toEqual({ done: true });
      expect(await service.done("session")).toEqual({ done: false });
      if (posted === undefined) {
        await expect
          .poll(
            async () =>
              await Array.fromAsync(
                log.read({ types: [ProcessManagerSucceeded.name] }),
              ),
          )
          .toHaveLength(1);
        expect(fetch).not.toHaveBeenCalled();
      } else {
        await expect.poll(() => fetch.mock.calls.length).toBe(1);
        const [url, request] = fetch.mock.calls[0]!;
        expect(url).toBe("https://discord.com/api/v10/channels/42/messages");
        expect(request?.headers).toMatchObject({
          Authorization: "Bot test-token",
        });
        expect(JSON.parse(request!.body as string)).toMatchObject({
          content: posted,
        });
      }
      expect(service.messages(channelId)).toHaveLength(1);
      expect(sessions.received).not.toHaveBeenCalled();
    } finally {
      service.stop();
      await router.stop();
      board.stop();
      vi.unstubAllGlobals();
    }
  },
);

test.each([
  {
    root: "bot-message",
    reference: { message_id: "100", fail_if_not_exists: false },
  },
  { root: "user-message", reference: undefined },
])(
  "a thread reply under a $root is posted to the reply channel",
  async ({ root, reference }) => {
    let nextId = 100;
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(async (_, request) =>
        Response.json({
          id: String(nextId++),
          channel_id: "42",
          author: { id: "7", bot: true },
          content: JSON.parse(request!.body as string).content,
          timestamp: "2026-10-04T10:00:00Z",
        }),
      );
    vi.stubGlobal("fetch", fetch);
    const plugin = createDiscordPlugin({ token: "test-token" });
    const log = new EventLog({
      store: new MemoryStore(),
      registry: buildEventRegistry({ ...stelisEvents, ...plugin.events }),
      commands: buildCommandRegistry({ ...stelisCommands, ...plugin.commands }),
    });
    await log.append(
      {
        type: SettingsChanged.name,
        payload: { bot: "helper", replyChannelId: "42" },
      },
      { origin: "seedData" },
    );
    const router = new ReactionRouter({
      log,
      processManagers: { sendReplies: plugin.processManagers.sendReplies! },
      handlers: plugin.handlers,
      executor: { run: vi.fn(), kill: vi.fn() },
    });
    const sent = (messageId: string, content: string, threadId?: string) =>
      ChannelMessageSent.create({
        channelId: "channel",
        authorId: "helper",
        messageId,
        content,
        mentions: [],
        ...(threadId ? { threadId } : {}),
      });
    try {
      await router.start();
      await log.append(sent("bot-message", "Here is the answer"), {
        origin: "test",
      });
      await expect.poll(() => fetch.mock.calls.length).toBe(1);
      await log.append(sent("reply", "And one more thing", root), {
        origin: "test",
      });
      await expect.poll(() => fetch.mock.calls.length).toBe(2);
      const body = JSON.parse(fetch.mock.calls[1]![1]!.body as string);
      expect(body.content).toBe("And one more thing");
      expect(body.message_reference).toEqual(reference);
    } finally {
      await router.stop();
      vi.unstubAllGlobals();
    }
  },
);
