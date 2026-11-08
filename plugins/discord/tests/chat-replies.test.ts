import { MemoryStore } from "stelisjs/testing";
import { expect, test, vi } from "vite-plus/test";
import { MemoryAttachmentStore } from "../../../stelis/src/testing/memory-attachment-store.js";
import { defineBot } from "../../../stelis/src/core/bots/bot.js";
import { ChatBoard } from "../../../stelis/src/core/bots/chat-board.js";
import { ChatService, type ChatSessions } from "../../../stelis/src/core/bots/chat-service.js";
import { sendBotReplyHandler } from "../../../stelis/src/core/bots/send-chat-message.js";
import { buildCommandRegistry } from "../../../stelis/src/core/events/command.js";
import { buildEventRegistry } from "../../../stelis/src/core/events/event.js";
import { EventLog } from "../../../stelis/src/core/events/event-log.js";
import { stelisCommands, stelisEvents } from "../../../stelis/src/core/system/stelis-events.js";
import { WorkflowRouter } from "../../../stelis/src/core/runs/workflow-router.js";
import { TriggerDispatcher } from "../../../stelis/src/core/triggers/trigger-dispatcher.js";
import { createDiscordPlugin } from "../config.js";

test.each([undefined, "Here is the answer"])(
  "ending a session sends exactly one Discord message: %s",
  async (reply) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () =>
      Response.json({
        id: "100",
        channel_id: "42",
        author: { id: "7", bot: true },
        content: reply ?? "Session finished",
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
    const board = new ChatBoard({ log });
    let running: string | undefined = "session";
    let chatId: string;
    const sessions: ChatSessions = {
      received: vi.fn(),
      nextMessage: async () => undefined,
      stopSession: () => false,
      done: () => {
        running = undefined;
        return true;
      },
      status: () => ({ running, queued: 0 }),
      activity: () => false,
      session: () => ({ runId: "session", chatId, bot: "helper", lastMessageId: "" }),
      onChange: () => () => {},
    };
    const router = new WorkflowRouter({
      log,
      workflows: {},
      handlers: [...plugin.handlers, sendBotReplyHandler(() => service)],
      executor: {
        run: async () => {
          throw new Error("No workflow steps expected");
        },
      },
    });
    const service: ChatService = new ChatService({
      log,
      board,
      bots: [defineBot({ id: "helper", name: "Helper", newSession: "true" })],
      sessions,
      runBoard: { get: () => undefined },
      workflows: router,
      attachments: new MemoryAttachmentStore(),
      sessionFinishedDelayMs: 0,
    });
    const preset = plugin.triggerTemplates[1].trigger;
    const dispatcher = new TriggerDispatcher({
      log,
      triggers: {
        list: () => [
          {
            id: "discord-replies",
            on: { ...preset.on, where: { bot: "helper" } },
            dispatch: {
              ...preset.dispatch,
              payload: { ...preset.dispatch.payload, channelId: "42" },
            },
          },
        ],
      },
    });
    try {
      await board.start();
      await router.start();
      service.start();
      dispatcher.start();
      ({ chatId } = await service.open("helper"));
      if (reply) {
        await service.say(chatId, "session", reply);
        await expect.poll(() => service.messages(chatId)).toHaveLength(1);
      }
      expect(await service.done(chatId, "session")).toEqual({ done: true });
      expect(await service.done(chatId, "session")).toEqual({ done: false });
      await expect.poll(() => fetch.mock.calls.length).toBe(1);
      expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string)).toMatchObject({
        content: reply ?? "Session finished",
      });
      expect(service.messages(chatId)).toHaveLength(1);
      expect(sessions.received).not.toHaveBeenCalled();
    } finally {
      dispatcher.stop();
      service.stop();
      await router.stop();
      board.stop();
      vi.unstubAllGlobals();
    }
  },
);
